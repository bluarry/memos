import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createInitialState, EditorProvider } from "@/components/MemoEditor/edit/state";
import { EditorToolbar } from "@/components/MemoEditor/edit/Toolbar/EditorToolbar";

vi.mock("@/components/MemoEditor/edit/Toolbar/InsertMenu", () => ({ default: () => null }));
vi.mock("@/components/MemoEditor/edit/Toolbar/AudienceMenu", () => ({ default: () => null }));
vi.mock("@/utils/i18n", () => ({ useTranslate: () => (key: string) => key }));

it("offers a full-screen toggle for an inline editor", () => {
  const onToggleFocusMode = vi.fn();
  const initial = createInitialState();
  initial.content = "A thought";
  render(
    <EditorProvider initialEditorState={initial}>
      <EditorToolbar
        onSave={vi.fn()}
        onAudioRecorderClick={vi.fn()}
        viewToggles={{ onToggleFocusMode }}
        sourceMode={{ isSourceMode: false, onToggle: vi.fn() }}
        onInsertImages={vi.fn()}
      />
    </EditorProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "editor.focus-mode" }));
  expect(onToggleFocusMode).toHaveBeenCalledOnce();
});
