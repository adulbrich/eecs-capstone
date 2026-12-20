import type {
  Node,
  NoSubstitutionTemplateLiteral,
  SourceFile,
  StringLiteral,
} from "typescript/ast";
import {
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
} from "typescript/ast";
import type { TranspileOptions } from "typescript/sync";
import { API } from "typescript/sync";

/**
 * The one door onto the compiler API, for the tests that read source as a
 * tree. The compiler is a native process behind a client, so this holds one
 * client per test file and starts it on first use.
 */
export * from "typescript/ast";

let client: API | undefined;

function compiler(): API {
  client ??= new API();
  return client;
}

/**
 * The syntax tree of `source`, read as TypeScript or TSX by the extension of
 * `file`. A syntax error leaves a partial tree: see `parseOrThrow`.
 */
export function parseSource(file: string, source: string): SourceFile {
  // The lease covers the compiler's own copy. The tree returned is local.
  using lease = compiler().createSourceFile(file, source);
  return lease.sourceFile;
}

/**
 * `parseSource`, refusing a file with a syntax error. A scan reads a partial
 * tree as "nothing here" rather than as a problem. `npm run typecheck` catches
 * the error first in CI, but a scan that can quietly examine nothing is no
 * check at all.
 */
export function parseOrThrow(file: string, source: string): SourceFile {
  const { diagnostics = [] } = transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
  });
  if (diagnostics.length > 0) {
    throw new Error(
      `${file} did not parse, so it cannot be scanned. Fix the syntax error; typecheck will name it.`
    );
  }
  return parseSource(file, source);
}

export function transpileModule(source: string, options: TranspileOptions) {
  return compiler().transpileModule(source, options);
}

/** A quoted string or a template literal with no substitutions. */
export function isStringLiteralLike(
  node: Node
): node is StringLiteral | NoSubstitutionTemplateLiteral {
  return isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);
}
