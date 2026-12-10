import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initTheme, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, type TUI } from "@earendil-works/pi-tui";
import { BtwOverlayComponent } from "../extensions/btw";

initTheme("dark", false);

const theme = {
  fg: (_name: string, text: string) => text,
  bg: (_name: string, text: string) => text,
  italic: (text: string) => text,
  bold: (text: string) => text,
} as ExtensionContext["ui"]["theme"];

/** Marks the colour each row was painted with. */
const markedTheme = {
  fg: (name: string, text: string) => `<fg:${name}>${text}</fg:${name}>`,
  bg: (name: string, text: string) => `<bg:${name}>${text}</bg:${name}>`,
  italic: (text: string) => `<italic>${text}</italic>`,
  bold: (text: string) => `<bold>${text}</bold>`,
} as unknown as ExtensionContext["ui"]["theme"];

function makeOverlay(entries: any[], overlayTheme = theme): BtwOverlayComponent {
  return new BtwOverlayComponent(
    { mode: "fullscreen", requestRender: () => {}, terminal: { write: () => {} } } as unknown as TUI,
    overlayTheme,
    new KeybindingsManager(TUI_KEYBINDINGS),
    () => entries,
    () => null,
    () => "contextual",
    () => "window",
    () => {},
    () => {},
    () => {},
    () => {},
    () => "local",
  );
}

/** The transcript viewport of a rendered frame (4 chrome rows above, 5 below). */
function transcriptWindow(overlay: BtwOverlayComponent): string {
  const frame = overlay.render(80);
  const chrome = "overlay chrome changed, update transcriptWindow";
  // 30 pinned rows make the dialog 23 rows tall, and the rule rows at 3 and 18 fence in
  // the viewport; row 4 is a tool row in every fixture here. Any other shape means
  // render() moved rows, so retarget this helper.
  expect(frame.length, chrome).toBe(23);
  expect(frame[0], chrome).toContain("┌");
  expect(frame[3], chrome).toContain("├");
  expect(frame[4], chrome).toContain("Tool");
  expect(frame[18], chrome).toContain("├");
  expect(frame[22], chrome).toContain("└");
  return frame.slice(4, frame.length - 5).join("\n");
}

/**
 * Two calls whose results finish out of order. A result lands when its tool finishes,
 * so the entries read call1, call2, result(2), result(1).
 */
function interleavedThread(): any[] {
  return [
    { id: 1, turnId: 1, type: "tool-call", toolCallId: "call-1", toolName: "bash", args: "ls" },
    { id: 2, turnId: 1, type: "tool-call", toolCallId: "call-2", toolName: "read", args: "SKILL.md" },
    { id: 3, turnId: 1, type: "tool-result", toolCallId: "call-2", toolName: "read", content: "READ-RESULT", truncated: false, isError: false, streaming: false },
    { id: 4, turnId: 1, type: "tool-result", toolCallId: "call-1", toolName: "bash", content: "BASH-RESULT", truncated: false, isError: false, streaming: false },
  ];
}

// The transcript viewport follows the terminal height, so pin rows across the suite.
let originalRows: PropertyDescriptor | undefined;
beforeEach(() => {
  originalRows = Object.getOwnPropertyDescriptor(process.stdout, "rows");
  Object.defineProperty(process.stdout, "rows", { value: 30, configurable: true });
});
afterEach(() => {
  if (originalRows) Object.defineProperty(process.stdout, "rows", originalRows);
  else Reflect.deleteProperty(process.stdout, "rows");
});

describe("BTW overlay tool result ordering", () => {
  it("paints each result under its own call when parallel calls finish out of order", () => {
    // Event order would read call1, call2, result(2), result(1); grouped by tool call id
    // each tool stays one run, the order the main session shows.
    const window = transcriptWindow(makeOverlay(interleavedThread()));
    const at = (needle: string) => window.indexOf(needle);

    expect(at("bash")).toBeGreaterThan(-1);
    expect(at("BASH-RESULT")).toBeGreaterThan(at("bash"));
    expect(at("read")).toBeGreaterThan(at("BASH-RESULT"));
    expect(at("READ-RESULT")).toBeGreaterThan(at("read"));

    // Grouping painted each result already, so the fallback must not repeat it.
    expect(window.match(/BASH-RESULT/g)).toHaveLength(1);
    expect(window.match(/READ-RESULT/g)).toHaveLength(1);
  });

  it("prints a plain successful result without a header", () => {
    const window = transcriptWindow(makeOverlay([
      { id: 1, turnId: 1, type: "tool-call", toolCallId: "call-1", toolName: "read", args: "SKILL.md" },
      { id: 2, turnId: 1, type: "tool-result", toolCallId: "call-1", toolName: "read", content: "READ-RESULT", truncated: false, isError: false, streaming: false },
    ]));

    expect(window).not.toContain("↳");
    expect(window).toContain("    READ-RESULT");
  });

  it("paints each result state with its own colour and words the ones worth a row", () => {
    const resultRows = (state: Record<string, unknown>) =>
      transcriptWindow(makeOverlay([
        { id: 1, turnId: 1, type: "tool-call", toolCallId: "call-1", toolName: "bash", args: "ls" },
        { id: 2, turnId: 1, type: "tool-result", toolCallId: "call-1", toolName: "bash", content: "OUT", truncated: false, isError: false, streaming: false, ...state },
      ], markedTheme));

    expect(resultRows({})).toContain("    <fg:dim>OUT</fg:dim>");
    expect(resultRows({ streaming: true })).toContain("    <fg:warning>OUT</fg:warning>");
    expect(resultRows({ truncated: true })).toContain("<fg:dim>↳ truncated</fg:dim>");
    expect(resultRows({ streaming: true, truncated: true })).toContain("<fg:warning>↳ truncated</fg:warning>");
    expect(resultRows({ streaming: true })).not.toContain("↳");

    // A failure is worth a word, in the failure's colour, alone and beside "truncated".
    expect(resultRows({ isError: true })).toContain("    <fg:error>OUT</fg:error>");
    expect(resultRows({ isError: true })).toContain("<fg:error>↳ error</fg:error>");

    const failed = resultRows({ isError: true, truncated: true });
    expect(failed).toContain("    <fg:error>OUT</fg:error>");
    expect(failed).toContain("<fg:error>↳ error · truncated</fg:error>");
  });
});
