import { LanguageDescription, LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language';

function legacy(parser: StreamParser<unknown>): LanguageSupport {
  return new LanguageSupport(StreamLanguage.define(parser));
}

/**
 * Curated subset of CodeMirror 6 languages for Markdown fenced code blocks.
 * Replaces `@codemirror/language-data` so Vite emits ~20 focused chunks instead of 110+.
 */
export const curatedCodeLanguages: LanguageDescription[] = [
  LanguageDescription.of({
    name: 'Go',
    alias: ['golang'],
    extensions: ['go'],
    load: () => import('@codemirror/lang-go').then((m) => m.go()),
  }),
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'node', 'ecmascript'],
    extensions: ['js', 'mjs', 'cjs'],
    load: () => import('@codemirror/lang-javascript').then((m) => m.javascript()),
  }),
  LanguageDescription.of({
    name: 'JSX',
    extensions: ['jsx'],
    load: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  }),
  LanguageDescription.of({
    name: 'TypeScript',
    alias: ['ts'],
    extensions: ['ts', 'mts', 'cts'],
    load: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true })),
  }),
  LanguageDescription.of({
    name: 'TSX',
    extensions: ['tsx'],
    load: () =>
      import('@codemirror/lang-javascript').then((m) =>
        m.javascript({ jsx: true, typescript: true })
      ),
  }),
  LanguageDescription.of({
    name: 'Python',
    alias: ['py'],
    extensions: ['py', 'pyw'],
    load: () => import('@codemirror/lang-python').then((m) => m.python()),
  }),
  LanguageDescription.of({
    name: 'Java',
    extensions: ['java'],
    load: () => import('@codemirror/lang-java').then((m) => m.java()),
  }),
  LanguageDescription.of({
    name: 'C++',
    alias: ['cpp', 'c', 'cc', 'cxx', 'h', 'hpp'],
    extensions: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp'],
    load: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  }),
  LanguageDescription.of({
    name: 'Rust',
    alias: ['rs'],
    extensions: ['rs'],
    load: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  }),
  LanguageDescription.of({
    name: 'SQL',
    alias: ['sqlite', 'postgres', 'postgresql', 'mysql'],
    extensions: ['sql'],
    load: () => import('@codemirror/lang-sql').then((m) => m.sql()),
  }),
  LanguageDescription.of({
    name: 'JSON',
    alias: ['jsonc', 'json5'],
    extensions: ['json'],
    load: () => import('@codemirror/lang-json').then((m) => m.json()),
  }),
  LanguageDescription.of({
    name: 'YAML',
    alias: ['yml'],
    extensions: ['yaml', 'yml'],
    load: () => import('@codemirror/lang-yaml').then((m) => m.yaml()),
  }),
  LanguageDescription.of({
    name: 'HTML',
    alias: ['htm'],
    extensions: ['html', 'htm'],
    load: () => import('@codemirror/lang-html').then((m) => m.html()),
  }),
  LanguageDescription.of({
    name: 'CSS',
    alias: ['scss', 'less'],
    extensions: ['css', 'scss', 'less'],
    load: () => import('@codemirror/lang-css').then((m) => m.css()),
  }),
  LanguageDescription.of({
    name: 'XML',
    alias: ['svg'],
    extensions: ['xml', 'svg'],
    load: () => import('@codemirror/lang-xml').then((m) => m.xml()),
  }),
  LanguageDescription.of({
    name: 'PHP',
    extensions: ['php'],
    load: () => import('@codemirror/lang-php').then((m) => m.php()),
  }),
  LanguageDescription.of({
    name: 'Vue',
    extensions: ['vue'],
    load: () => import('@codemirror/lang-vue').then((m) => m.vue()),
  }),
  LanguageDescription.of({
    name: 'Markdown',
    alias: ['md'],
    extensions: ['md', 'markdown'],
    load: () => import('@codemirror/lang-markdown').then((m) => m.markdown()),
  }),
  LanguageDescription.of({
    name: 'Shell',
    alias: ['bash', 'sh', 'zsh', 'shellscript'],
    extensions: ['sh', 'bash', 'zsh'],
    load: () => import('@codemirror/legacy-modes/mode/shell').then((m) => legacy(m.shell)),
  }),
  LanguageDescription.of({
    name: 'PowerShell',
    alias: ['ps1', 'pwsh', 'ps'],
    extensions: ['ps1', 'psm1'],
    load: () =>
      import('@codemirror/legacy-modes/mode/powershell').then((m) => legacy(m.powerShell)),
  }),
  LanguageDescription.of({
    name: 'Dockerfile',
    alias: ['docker'],
    filename: /Dockerfile/i,
    load: () =>
      import('@codemirror/legacy-modes/mode/dockerfile').then((m) => legacy(m.dockerFile)),
  }),
  LanguageDescription.of({
    name: 'TOML',
    extensions: ['toml'],
    load: () => import('@codemirror/legacy-modes/mode/toml').then((m) => legacy(m.toml)),
  }),
  LanguageDescription.of({
    name: 'Diff',
    alias: ['patch'],
    extensions: ['diff', 'patch'],
    load: () => import('@codemirror/legacy-modes/mode/diff').then((m) => legacy(m.diff)),
  }),
  LanguageDescription.of({
    name: 'Nginx',
    extensions: ['conf'],
    load: () => import('@codemirror/legacy-modes/mode/nginx').then((m) => legacy(m.nginx)),
  }),
  LanguageDescription.of({
    name: 'Properties',
    alias: ['ini', 'env', 'dotenv'],
    extensions: ['ini', 'properties', 'env'],
    load: () =>
      import('@codemirror/legacy-modes/mode/properties').then((m) => legacy(m.properties)),
  }),
  LanguageDescription.of({
    name: 'Ruby',
    alias: ['rb'],
    extensions: ['rb'],
    load: () => import('@codemirror/legacy-modes/mode/ruby').then((m) => legacy(m.ruby)),
  }),
  LanguageDescription.of({
    name: 'Swift',
    extensions: ['swift'],
    load: () => import('@codemirror/legacy-modes/mode/swift').then((m) => legacy(m.swift)),
  }),
  LanguageDescription.of({
    name: 'C#',
    alias: ['csharp', 'cs'],
    extensions: ['cs'],
    load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.csharp)),
  }),
  LanguageDescription.of({
    name: 'Kotlin',
    alias: ['kt'],
    extensions: ['kt', 'kts'],
    load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.kotlin)),
  }),
  LanguageDescription.of({
    name: 'Protobuf',
    alias: ['proto'],
    extensions: ['proto'],
    load: () =>
      import('@codemirror/legacy-modes/mode/protobuf').then((m) => legacy(m.protobuf)),
  }),
  LanguageDescription.of({
    name: 'Lisp',
    alias: ['commonlisp', 'cl', 'elisp'],
    extensions: ['lisp', 'lsp', 'cl', 'el'],
    load: () =>
      import('@codemirror/legacy-modes/mode/commonlisp').then((m) => legacy(m.commonLisp)),
  }),
  LanguageDescription.of({
    name: 'Clojure',
    alias: ['clj', 'cljs', 'edn'],
    extensions: ['clj', 'cljs', 'cljc', 'edn'],
    load: () =>
      import('@codemirror/legacy-modes/mode/clojure').then((m) => legacy(m.clojure)),
  }),
  LanguageDescription.of({
    name: 'Scheme',
    alias: ['scm', 'racket'],
    extensions: ['scm', 'ss', 'rkt'],
    load: () =>
      import('@codemirror/legacy-modes/mode/scheme').then((m) => legacy(m.scheme)),
  }),
  LanguageDescription.of({
    name: 'Lua',
    extensions: ['lua'],
    load: () => import('@codemirror/legacy-modes/mode/lua').then((m) => legacy(m.lua)),
  }),
  LanguageDescription.of({
    name: 'Haskell',
    alias: ['hs'],
    extensions: ['hs', 'lhs'],
    load: () =>
      import('@codemirror/legacy-modes/mode/haskell').then((m) => legacy(m.haskell)),
  }),
  LanguageDescription.of({
    name: 'Scala',
    extensions: ['scala', 'sc'],
    load: () =>
      import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.scala)),
  }),
  LanguageDescription.of({
    name: 'CMake',
    extensions: ['cmake'],
    filename: /CMakeLists\.txt/i,
    load: () => import('@codemirror/legacy-modes/mode/cmake').then((m) => legacy(m.cmake)),
  }),
];

export interface CodeLanguageOption {
  id: string;
  label: string;
  aliases: string[];
}

export const codeLanguageOptions: CodeLanguageOption[] = [
  { id: '', label: 'Plain Text', aliases: ['text', 'txt', 'plain'] },
  { id: 'mermaid', label: 'Mermaid', aliases: ['diagram', 'flowchart'] },
  ...curatedCodeLanguages.map((desc) => ({
    id: (desc.extensions[0] || desc.alias[0] || desc.name).toLowerCase(),
    label: desc.name,
    aliases: [...desc.alias, ...desc.extensions].map((a) => a.toLowerCase()),
  })),
];
