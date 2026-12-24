module.exports = {
  "forbidden": [
    {
      "name": "no-circular-dependencies",
      "severity": "error",
      "from": {},
      "to": {
        "circular": true
      }
    },
    {
      "name": "no-unresolved-imports",
      "severity": "warn",
      "from": {},
      "to": {
        "couldNotResolve": true
      }
    },
    {
      "name": "packages-must-not-import-apps",
      "severity": "error",
      "from": {
        "path": "^packages/"
      },
      "to": {
        "path": "^apps/"
      }
    },
    {
      "name": "workspace-boundary-apps-api",
      "severity": "warn",
      "from": {
        "path": "^apps/api/"
      },
      "to": {
        "path": "^(?:apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-flow",
      "severity": "warn",
      "from": {
        "path": "^apps/flow/"
      },
      "to": {
        "path": "^(?:apps/api|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-media",
      "severity": "warn",
      "from": {
        "path": "^apps/media/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-media-api",
      "severity": "warn",
      "from": {
        "path": "^apps/media/api/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-media-gateway",
      "severity": "warn",
      "from": {
        "path": "^apps/media/gateway/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media/api|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-media-video",
      "severity": "warn",
      "from": {
        "path": "^apps/media/video/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media/api|apps/media/gateway|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-apps-web",
      "severity": "warn",
      "from": {
        "path": "^apps/web/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-core",
      "severity": "warn",
      "from": {
        "path": "^core/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-mcp",
      "severity": "warn",
      "from": {
        "path": "^mcp/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-packages-error-catcher",
      "severity": "warn",
      "from": {
        "path": "^packages/error-catcher/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-packages-host-agent",
      "severity": "warn",
      "from": {
        "path": "^packages/host-agent/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/runner-core|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-packages-runner-core",
      "severity": "warn",
      "from": {
        "path": "^packages/runner-core/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/sdk|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-packages-sdk",
      "severity": "warn",
      "from": {
        "path": "^packages/sdk/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/workflow-core|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-packages-workflow-core",
      "severity": "warn",
      "from": {
        "path": "^packages/workflow-core/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|vps)/",
        "dependencyTypes": [
          "local"
        ]
      }
    },
    {
      "name": "workspace-boundary-vps",
      "severity": "warn",
      "from": {
        "path": "^vps/"
      },
      "to": {
        "path": "^(?:apps/api|apps/flow|apps/media|apps/media/api|apps/media/gateway|apps/media/video|apps/web|core|mcp|packages/error-catcher|packages/host-agent|packages/runner-core|packages/sdk|packages/workflow-core)/",
        "dependencyTypes": [
          "local"
        ]
      }
    }
  ],
  "options": {
    "doNotFollow": {
      "path": "(^|/)node_modules/"
    },
    "exclude": {
      "path": "(^|/)(node_modules|dist|build|coverage|fixtures|\\.turbo|\\.wrangler)/"
    },
    "tsPreCompilationDeps": true,
    "enhancedResolveOptions": {
      "exportsFields": [
        "exports"
      ],
      "conditionNames": [
        "types",
        "import",
        "require",
        "node",
        "default"
      ],
      "mainFields": [
        "types",
        "module",
        "main"
      ]
    }
  }
};

/* Generated build outputs are not source modules. */
{
  const exclude = module.exports.options.exclude;
  const previous =
    typeof exclude === "string" ? exclude : exclude.path;
  const generated = "(^|/)(dist-module|\\.turbo)(/|$)";
  const combined = "(?:" + previous + ")|" + generated;

  module.exports.options.exclude =
    typeof exclude === "string"
      ? combined
      : { ...exclude, path: combined };
}


// ORB architecture relocation boundaries
{
  const moves = {
  "mcp": "apps/mcp",
  "vps": "apps/vps",
  "apps/media/api": "apps/media-api",
  "apps/media/gateway": "apps/media-gateway",
  "apps/media/video": "apps/media-video"
};

  function rewritePath(value) {
    if (typeof value !== "string") {
      return value;
    }

    for (const [from, to] of Object.entries(moves)) {
      const escaped = from.replace(
        /[.*+?^$${}()|[\]\\]/g,
        "\\$&",
      );

      value = value.replace(
        new RegExp(
          "(^|[^\\w/.-])" +
          escaped +
          "(?=/|\\$|\\)|\\||$)",
          "g",
        ),
        (_, prefix) => prefix + to,
      );
    }

    return value;
  }

  for (const rule of module.exports.forbidden) {
    for (const side of ["from", "to"]) {
      const condition = rule[side];

      if (!condition) continue;

      for (const key of ["path", "pathNot"]) {
        const value = condition[key];

        if (Array.isArray(value)) {
          condition[key] = value.map(rewritePath);
        } else if (typeof value === "string") {
          condition[key] = rewritePath(value);
        }
      }
    }
  }
}
