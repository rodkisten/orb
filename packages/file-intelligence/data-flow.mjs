/** Conservative lexical usage analysis; not a control-flow or alias proof. */
export function analyzeBlockUsage(ts, checker, block, enclosing) {
  const bindings = new Map();
  const hazards = new Set();

  // Desembrulha aliases (ex: imports ou shorthand properties `{ x }`) para que
  // todas as referências à mesma variável apontem para o mesmo Symbol canônico.
  const canonical = (node) => {
    const sym = checker.getSymbolAtLocation(node);
    if (!sym) return undefined;
    return sym.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(sym)
      : sym;
  };

  // Usa getStart() em vez de .pos porque .pos inclui trivia (espaços e comentários)
  // antes do nó, o que pode gerar falsos negativos nos limites exatos do bloco.
  function inside(node, region) {
    return (
      node.getSourceFile() === region.getSourceFile() &&
      node.getStart() >= region.getStart() &&
      node.end <= region.end
    );
  }

  // Filtra identificadores que são apenas nomes sintáticos (tipos, rótulos,
  // nomes de propriedades em `obj.prop` ou `{ prop: val }`) e não variáveis.
  function isValueIdentifier(node) {
    const parent = node.parent;
    if (!parent) return false;

    // Ignora qualquer nó dentro de anotações de tipo (ex: `const a: MinhaVar`)
    let curr = node;
    while (curr && curr !== enclosing) {
      if (ts.isTypeNode(curr)) return false;
      curr = curr.parent;
    }

    // Lado direito de `obj.prop` não é leitura da variável `prop`
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
      return false;
    }

    // Chave de objeto `{ prop: 1 }` não é leitura da variável `prop`
    // (nota: `{ prop }` é ShorthandPropertyAssignment e DEVE passar como valor)
    if (ts.isPropertyAssignment(parent) && parent.name === node) {
      return false;
    }

    // Rótulos de break/continue (`loop: for(...)`) não são variáveis
    if (
      (ts.isLabeledStatement(parent) ||
        ts.isBreakStatement(parent) ||
        ts.isContinueStatement(parent)) &&
      parent.label === node
    ) {
      return false;
    }

    return true;
  }

  // Detecta se uma expressão está do lado esquerdo de uma atribuição direta
  // ou dentro de um padrão de desestruturação sendo atribuído (ex: `({ a } = obj)`).
  function isAssignmentTarget(target) {
    let curr = target;
    while (curr && curr !== block) {
      const parent = curr.parent;
      if (!parent) break;

      if (
        ts.isBinaryExpression(parent) &&
        parent.left === curr &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        return {
          isWrite: true,
          isPureAssign: parent.operatorToken.kind === ts.SyntaxKind.EqualsToken,
        };
      }

      // Continua subindo se estiver dentro de `[a, b] = ...` ou `({ a: b } = ...)`
      if (
        ts.isArrayLiteralExpression(parent) ||
        ts.isObjectLiteralExpression(parent) ||
        (ts.isPropertyAssignment(parent) && parent.initializer === curr) ||
        ts.isShorthandPropertyAssignment(parent) ||
        ts.isSpreadAssignment(parent) ||
        ts.isSpreadElement(parent)
      ) {
        curr = parent;
        continue;
      }

      break;
    }
    return { isWrite: false, isPureAssign: false };
  }

  function visit(node, after = false) {
    // Escopos dinâmicos invalidam qualquer análise léxica estática
    if (ts.isWithStatement(node)) {
      hazards.add("dynamic-scope-with");
      return;
    }

    if (ts.isFunctionLike(node)) {
      if (!after) {
        hazards.add("nested-function");
        return; // Dentro do bloco, não descemos na função aninhada (escopo isolado)
      }
      // IMPORTANTE: Quando `after === true`, NÃO damos `return` aqui!
      // Uma closure definida *depois* do bloco (ex: `return () => x`) lê variáveis
      // do escopo externo após a execução do bloco e precisa marcar `usedAfter = true`.
    }

    if (!after) {
      // Chamadas de função ou `new` podem ter efeitos colaterais ou mutar objetos passados
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        hazards.add("unknown-call-effects");
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "eval"
        ) {
          hazards.add("direct-eval");
        }
      }

      // Fluxos de controle que saem do bloco impedem extração simples para função
      if (ts.isReturnStatement(node)) hazards.add("non-local-return");
      if (ts.isThrowStatement(node)) hazards.add("throw-statement");
      if (ts.isAwaitExpression(node)) hazards.add("await-expression");
      if (ts.isYieldExpression(node)) hazards.add("yield-expression");

      if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
        // Verifica se o alvo do break/continue está fora do bloco analisado
        let p = node.parent;
        let breaksOutside = true;
        while (p && p !== block) {
          if (
            !node.label &&
            (ts.isIterationStatement(p) || ts.isSwitchStatement(p))
          ) {
            breaksOutside = false;
            break;
          }
          if (
            node.label &&
            ts.isLabeledStatement(p) &&
            p.label.text === node.label.text
          ) {
            breaksOutside = false;
            break;
          }
          p = p.parent;
        }
        if (breaksOutside) hazards.add("non-local-jump");
      }
    }

    if (ts.isIdentifier(node) && isValueIdentifier(node)) {
      const symbol = canonical(node);
      const declarations = symbol?.declarations ?? [];

      if (
        declarations.some(
          (d) =>
            ts.isVariableDeclaration(d) ||
            ts.isParameter(d) ||
            ts.isBindingElement(d),
        )
      ) {
        // Só registramos no Map durante a visita ao bloco principal (`!after`).
        // Na fase `after`, apenas variáveis já conhecidas pelo bloco importam.
        if (after) {
          const existing = bindings.get(symbol);
          if (existing) existing.usedAfter = true;
        } else {
          const entry = bindings.get(symbol) ?? {
            name: node.text,
            local: declarations.some((d) => inside(d, block)),
            reads: 0,
            writes: 0,
            usedAfter: false,
          };

          // Sobe a cadeia de acessos (`a.b[c]`) para identificar o alvo raiz da expressão
          let target = node;
          while (
            (ts.isPropertyAccessExpression(target.parent) ||
              ts.isElementAccessExpression(target.parent)) &&
            target.parent.expression === target
          ) {
            target = target.parent;
          }

          const parent = target.parent;
          const { isWrite: assignment, isPureAssign } =
            isAssignmentTarget(target);

          const update =
            (ts.isPrefixUnaryExpression(parent) ||
              ts.isPostfixUnaryExpression(parent)) &&
            (parent.operator === ts.SyntaxKind.PlusPlusToken ||
              parent.operator === ts.SyntaxKind.MinusMinusToken);

          const isDelete =
            ts.isDeleteExpression(parent) && parent.expression === target;

          if (assignment || update || isDelete) {
            entry.writes++;
            // Se o alvo não é o próprio identificador (ex: `obj.prop = 1` ou `delete obj.prop`),
            // estamos mutando uma propriedade e não reatribuindo a variável em si.
            if (target !== node) hazards.add("property-mutation");
          }

          // Verifica se este identificador é o próprio nome sendo declarado (`const x = 1`).
          // Nota: em `{ x } = obj` (ShorthandPropertyAssignment), `d.name` é o identificador,
          // mas em atribuição de desestruturação ele age como escrita, não declaração.
          const isDeclarationSite = declarations.some((d) => d.name === node);

          // Conta como leitura se não for o nome da declaração e:
          // - não for uma atribuição pura direta (`x = 1` não lê `x`, mas `x += 1` e `obj.x = 1` leem `x`/`obj`)
          if (
            !isDeclarationSite &&
            (!assignment || target !== node || !isPureAssign)
          ) {
            entry.reads++;
          }

          bindings.set(symbol, entry);
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, after));
  }

  // 1. Analisa o bloco alvo
  visit(block, false);

  // 2. Analisa tudo o que executa DEPOIS do bloco dentro da função/escopo envolvente
  const root = enclosing.body ?? enclosing;
  function later(node) {
    if (node.end <= block.end) return;

    if (node.getStart() >= block.end) {
      visit(node, true);
      return;
    }

    ts.forEachChild(node, later);
  }
  later(root);

  // 3. Caso o bloco esteja dentro de um loop (for, while, do-while) que também está
  // dentro de `enclosing`, as instruções do loop que aparecem *antes* do bloco no código
  // serão executadas *depois* dele na próxima iteração (back-edge do loop).
  let ancestor = block.parent;
  while (ancestor && ancestor !== root) {
    if (ts.isIterationStatement(ancestor)) {
      const loopStart = ancestor.getStart();
      const blockStart = block.getStart();
      function visitLoopBackEdge(node) {
        if (node.getStart() >= blockStart) return;
        if (node.end <= blockStart && node.getStart() >= loopStart) {
          visit(node, true);
          return;
        }
        ts.forEachChild(node, visitLoopBackEdge);
      }
      visitLoopBackEdge(ancestor);
    }
    ancestor = ancestor.parent;
  }

  const values = [...bindings.values()];
  const truncated = values.length > 100;

  // A análise só é considerada completa se não houve truncamento de variáveis
  // e não há construções dinâmicas que tornam o escopo léxico indecidível.
  const isComplete =
    !truncated &&
    !hazards.has("direct-eval") &&
    !hazards.has("dynamic-scope-with");

  return {
    bindings: values.slice(0, 100),
    inputs: values.filter((v) => !v.local && v.reads > 0).map((v) => v.name),
    outputs: values
      .filter((v) => (v.local || v.writes > 0) && v.usedAfter)
      .map((v) => v.name),
    externalWrites: values
      .filter((v) => !v.local && v.writes > 0)
      .map((v) => v.name),
    hazards: [...hazards],
    complete:
      isComplete &&
      hazards.size === 0 &&
      !values.some((v) => !v.local && v.writes > 0),
    scopeComplete: isComplete && !hazards.has("nested-function"),
    safeToTransform: false,
    truncated,
  };
}
