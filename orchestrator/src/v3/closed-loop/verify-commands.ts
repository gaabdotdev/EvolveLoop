import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface VerificationCommand {
  id: string;
  argv: string[];
  cwd?: string;
}

function npmVerificationCommands(workspace: string): VerificationCommand[] {
  const pkgPath = join(workspace, "package.json");
  if (!existsSync(pkgPath)) return [];
  let scripts: Record<string, string> = {};
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
      scripts?: Record<string, string>;
    };
    scripts = pkg.scripts ?? {};
  } catch {
    return [];
  }
  const cmds: VerificationCommand[] = [];
  if (scripts.build) cmds.push({ id: "build", argv: ["npm", "run", "build"], cwd: workspace });
  if (scripts["typecheck"]) {
    cmds.push({ id: "typecheck", argv: ["npm", "run", "typecheck"], cwd: workspace });
  }
  if (scripts.lint) cmds.push({ id: "lint", argv: ["npm", "run", "lint"], cwd: workspace });
  if (scripts["test:unit"]) {
    cmds.push({ id: "test:unit", argv: ["npm", "run", "test:unit"], cwd: workspace });
  } else if (scripts.test) {
    cmds.push({ id: "test", argv: ["npm", "test"], cwd: workspace });
  }
  return cmds;
}

/**
 * Python / Makefile projects (e.g. StockFlow): prefer project venv pytest, else make check.
 * Only activated when there is no npm verification surface.
 */
function pythonOrMakeVerificationCommands(workspace: string): VerificationCommand[] {
  const hasPytestIni = existsSync(join(workspace, "pytest.ini"));
  const hasPyproject = existsSync(join(workspace, "pyproject.toml"));
  const hasTestsDir = existsSync(join(workspace, "tests"));
  const venvPytest = join(workspace, ".venv", "bin", "python");
  const makefile = join(workspace, "Makefile");

  if (hasPytestIni || hasPyproject || hasTestsDir) {
    if (existsSync(venvPytest)) {
      return [
        {
          id: "pytest",
          argv: [venvPytest, "-m", "pytest"],
          cwd: workspace,
        },
      ];
    }
    return [
      {
        id: "pytest",
        argv: ["python3", "-m", "pytest"],
        cwd: workspace,
      },
    ];
  }

  if (existsSync(makefile)) {
    try {
      const body = readFileSync(makefile, "utf-8");
      if (/^check\s*:/m.test(body)) {
        return [{ id: "make-check", argv: ["make", "check"], cwd: workspace }];
      }
    } catch {
      /* ignore */
    }
  }

  return [];
}

/** Commands the delivery gate will actually run. An empty list is not a pass. */
export function listVerificationCommands(workspace: string): VerificationCommand[] {
  const npm = npmVerificationCommands(workspace);
  if (npm.length > 0) return npm;
  return pythonOrMakeVerificationCommands(workspace);
}
