# ORBrowser Mobile 3.0

A interface reutiliza a mesma conexão VNC e o perfil persistente do Chrome. Nenhuma credencial é salva no cliente.

## Modos de visualização

- **Ajustar** utiliza `scaleViewport` do noVNC e, no iPhone vertical, apresenta o desktop no palco de proporção 16:9. Ideal para clicar e avaliar a página inteira.
- **Explorar** utiliza `clipViewport` + `dragViewport` com escala original 1:1. Arrastar move o viewport e não interage com a página até voltar para Ajustar.
- A orientação horizontal fornece mais largura para o desktop. O servidor Xvfb permanece em 1920 × 1080: não prometemos alteração de resolução sem testar suporte a RandR e redimensionamento no servidor.
- O Chrome inicializa com `--start-maximized` para ocupar a área útil, mantendo o sandbox e os dados do perfil.

## Digitação e iOS

A entrada abre o teclado nativo do Safari (16px), traduz `input` e `compositionend` para eventos de tecla no noVNC e inclui atalhos Enter, Tab e Esc. Não há armazenamento de texto ou de senha no navegador cliente. Métodos de entrada complexos, emoji e acentuação podem depender do suporte a keysyms Unicode do servidor remoto.

## Validação manual

1. Abrir `/desktop/` no Safari vertical; conectar e conferir que a janela do Chrome está maximizada.
2. Alternar Ajustar e Explorar, arrastar o desktop e voltar a Ajustar para clicar.
3. Girar para paisagem e verificar ausência de corte na barra de ferramentas.
4. Abrir o teclado, testar caracteres, composição/acento, Backspace, Enter, Tab e Esc.
5. Alternar modo somente leitura, desconectar e reconectar; confirmar que Tampermonkey continua instalado.

O CI verifica build da interface e inicialização isolada. Gestos, IME do Safari e posição da janela precisam ser observados num dispositivo real após deploy.
