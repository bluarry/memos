import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createInitialState, EditorProvider, useEditorSelector } from "@/components/MemoEditor/edit/state";
import { EditorToolbar } from "@/components/MemoEditor/edit/Toolbar/EditorToolbar";
import InsertMenu from "@/components/MemoEditor/edit/Toolbar/InsertMenu";

vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  useTranslate: () => (key: string) => key,
}));
vi.mock("@/hooks/useCurrentUser", () => ({ default: () => undefined }));
const fnos = vi.hoisted(() => ({
  available: vi.fn<() => boolean | "photos" | "photos-upload">(() => false),
  directory: vi.fn(),
  search: vi.fn<(query: string) => { data?: { name: string; directory: boolean; photoId: string }[] }>(() => ({})),
  image: vi.fn(),
  upload: vi.fn(),
}));
vi.mock("@/hooks/useFnOSPhotos", () => ({
  useFnOSAvailable: fnos.available,
  useFnOSDirectory: fnos.directory,
  useFnOSSearch: fnos.search,
  useFnOSImage: fnos.image,
  uploadFnOSImage: fnos.upload,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ userGeneralSetting: undefined }) }));
vi.mock("@/hooks/useSpaceQueries", () => ({ useSpaces: () => ({ data: [] }) }));
vi.mock("@/contexts/SpaceContext", () => ({ useSpaceContext: () => ({ selectedSpaceName: undefined }) }));
vi.mock("@/components/map/useReverseGeocoding", () => ({ useReverseGeocoding: () => ({ data: undefined }) }));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

const viewToggles = {
  onToggleFocusMode: vi.fn(),
};

const richMode = { isSourceMode: false, onToggle: vi.fn() };

/** `hosted` mirrors an editor whose presentation belongs to a host (the global composer). */
const renderMenu = (onInsertImages = vi.fn(), isSaving = false, hosted = false, sourceMode = richMode) =>
  render(
    <EditorProvider>
      <InsertMenu
        isSaving={isSaving}
        onLocationChange={vi.fn()}
        onInsertImages={onInsertImages}
        onAudioRecorderClick={vi.fn()}
        viewToggles={hosted ? undefined : viewToggles}
        sourceMode={sourceMode}
      />
    </EditorProvider>,
  );

describe("InsertMenu", () => {
  test("shows attachment and inline-image actions in the intended order", () => {
    renderMenu();
    const trigger = screen.getByRole("button", { name: "common.add" });
    expect(trigger).toHaveAttribute("tabindex", "0");

    fireEvent.click(trigger);

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "editor.insert-menu.add-attachment",
      "editor.insert-menu.insert-image",
      "editor.audio-recorder.trigger",
      "editor.insert-menu.link-memo",
      "editor.insert-menu.add-location",
      "editor.focus-mode",
    ]);
  });

  test("drops focus mode but keeps source mode when a host owns the editor's presentation", () => {
    renderMenu(vi.fn(), false, true);

    fireEvent.click(screen.getByRole("button", { name: "common.add" }));

    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).not.toContain("editor.focus-mode");
    expect(screen.getByRole("menuitemcheckbox", { name: "editor.markdown-mode" })).toBeInTheDocument();
  });

  test.each([false, true])("shows source mode as a checkbox item that toggles it (on: %s)", (isSourceMode) => {
    const onToggle = vi.fn();
    renderMenu(vi.fn(), false, false, { isSourceMode, onToggle });

    fireEvent.click(screen.getByRole("button", { name: "common.add" }));
    const item = screen.getByRole("menuitemcheckbox", { name: "editor.markdown-mode" });
    expect(item).toHaveAttribute("aria-checked", String(isSourceMode));

    fireEvent.click(item);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  test("uses separate unrestricted and multi-image file inputs", () => {
    const onInsertImages = vi.fn();
    const { container } = renderMenu(onInsertImages);
    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    const attachmentInput = inputs.find((input) => input.accept === "");
    const inlineImageInput = inputs.find((input) => input.accept === "image/*");

    expect(attachmentInput).toBeDefined();
    expect(attachmentInput).toHaveAttribute("multiple");
    expect(inlineImageInput).toBeDefined();
    expect(inlineImageInput).toHaveAttribute("multiple");

    const image = new File(["image"], "photo.png", { type: "image/png" });
    fireEvent.change(inlineImageInput!, { target: { files: [image] } });
    expect(onInsertImages).toHaveBeenCalledWith([image]);
  });

  test.each([
    { source: true, destination: "Photos" },
    { source: "photos-upload" as const, destination: "" },
  ])("adds a photo from fnOS and uploads a local photo ($source)", async ({ source, destination }) => {
    const remote = new File(["image"], "remote.png", { type: "image/png" });
    const local = new File(["image"], "local.png", { type: "image/png" });
    fnos.available.mockReturnValue(source);
    fnos.directory.mockImplementation((path) => ({
      data: path === "" ? [{ name: "Photos", directory: true }] : [{ name: remote.name, directory: false }],
    }));
    fnos.image.mockImplementation((_path, name) => ({ data: name ? remote : undefined }));
    fnos.upload.mockResolvedValue(local);
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = vi.fn(() => "blob:fnos-photo");
        static revokeObjectURL = vi.fn();
      },
    );

    function DraftFiles() {
      const files = useEditorSelector((state) => state.localFiles);
      return <output>{files.map(({ file }) => file.name).join(", ")}</output>;
    }

    const queryClient = new QueryClient();
    const view = render(
      <QueryClientProvider client={queryClient}>
        <EditorProvider>
          <InsertMenu
            isSaving={false}
            onLocationChange={vi.fn()}
            onInsertImages={vi.fn()}
            onAudioRecorderClick={vi.fn()}
            sourceMode={richMode}
          />
          <DraftFiles />
        </EditorProvider>
      </QueryClientProvider>,
    );
    const openPhotoFolder = () => {
      fireEvent.click(screen.getByRole("button", { name: "common.add" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "fnos.title" }));
      fireEvent.click(screen.getByRole("button", { name: "Photos" }));
    };
    try {
      openPhotoFolder();
      fireEvent.click(screen.getByRole("button", { name: remote.name }));
      expect(screen.getByRole("img", { name: remote.name })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "editor.insert-menu.add-attachment" }));
      expect(screen.getByRole("status")).toHaveTextContent(remote.name);

      openPhotoFolder();
      const uploadInput = screen.getByRole("dialog").querySelector('input[type="file"]');
      expect(uploadInput).toBeTruthy();
      fireEvent.change(uploadInput!, { target: { files: [local] } });
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`${remote.name}, ${local.name}`));
      expect(fnos.upload.mock.lastCall?.[0]).toEqual({ file: local, path: destination });
    } finally {
      view.unmount();
      queryClient.clear();
      vi.unstubAllGlobals();
      fnos.available.mockReturnValue(false);
    }
  });

  test("selects an indexed fnOS photo and attaches its original to the draft", () => {
    const photo = new File(["original bytes"], "family.jpg", { type: "image/jpeg" });
    fnos.available.mockReturnValue("photos");
    fnos.directory.mockReturnValue({ data: [] });
    fnos.search.mockImplementation((keyword) => ({
      data: keyword === "family" ? [{ name: photo.name, directory: false, photoId: "42" }] : [],
    }));
    fnos.image.mockImplementation((_path, _name, id) => ({ data: id === "42" ? photo : undefined }));
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = vi.fn(() => "blob:fnos-original");
        static revokeObjectURL = vi.fn();
      },
    );

    function DraftFiles() {
      return <output>{useEditorSelector((state) => state.localFiles[0]?.file.name)}</output>;
    }

    const queryClient = new QueryClient();
    const view = render(
      <QueryClientProvider client={queryClient}>
        <EditorProvider>
          <InsertMenu
            isSaving={false}
            onLocationChange={vi.fn()}
            onInsertImages={vi.fn()}
            onAudioRecorderClick={vi.fn()}
            sourceMode={richMode}
          />
          <DraftFiles />
        </EditorProvider>
      </QueryClientProvider>,
    );
    try {
      fireEvent.click(screen.getByRole("button", { name: "common.add" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "fnos.title" }));
      expect(screen.queryByRole("button", { name: "setting.memo-export.import-label" })).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole("textbox", { name: "common.search" }), { target: { value: "family" } });
      fireEvent.click(screen.getByRole("button", { name: "common.search" }));
      fireEvent.click(screen.getByRole("button", { name: photo.name }));
      expect(fnos.image).toHaveBeenLastCalledWith(photo.name, photo.name, "42");
      expect(screen.getByRole("img", { name: photo.name })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "editor.insert-menu.add-attachment" }));
      expect(screen.getByRole("status")).toHaveTextContent(photo.name);
    } finally {
      view.unmount();
      queryClient.clear();
      vi.unstubAllGlobals();
      fnos.search.mockReturnValue({});
      fnos.available.mockReturnValue(false);
    }
  });

  test("disables insertion controls while saving", () => {
    const { container } = renderMenu(vi.fn(), true);

    expect(screen.getByRole("button", { name: "common.add" })).toBeDisabled();
    for (const input of container.querySelectorAll('input[type="file"]')) {
      expect(input).toBeDisabled();
    }
  });

  test("keeps the blocked Save focusable so its tooltip can say why", () => {
    const state = createInitialState();
    state.content = "memo";
    state.ui.pendingInlineImageInsertions = 1;

    render(
      <EditorProvider initialEditorState={state}>
        <EditorToolbar
          onSave={vi.fn()}
          onAudioRecorderClick={vi.fn()}
          viewToggles={viewToggles}
          sourceMode={richMode}
          onInsertImages={vi.fn()}
        />
      </EditorProvider>,
    );

    const save = screen.getByRole("button", { name: "editor.save" });
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).not.toHaveAttribute("tabindex", "-1");
    expect(save).toHaveAccessibleDescription("editor.validation.resolve-image-uploads");
  });
});
