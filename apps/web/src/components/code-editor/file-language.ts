import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

/** The language CodeMirror would pick for a file name, or null when none matches. Its grammar loads lazily
 *  through `load()`. Imported only by code-editor.tsx, so the language table stays in the editor's lazy chunk. */
export function describeFile(fileName: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, fileName);
}
