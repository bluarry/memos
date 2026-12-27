import { Button, Dialog, Field, Input, Spinner } from "@usememos/ui";
import { CheckIcon, ImageOffIcon, UploadIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFieldErrors } from "@/hooks/useFieldErrors";
import {
  fnosErrorKey,
  type GatewayItem,
  referenceFnOSAttachmentDirect,
  referenceFnOSDirect,
  referenceFnOSPhoto,
  useFnOSBinding,
  useFnOSLibrary,
  useFnOSPreview,
} from "@/hooks/useFnOSGateway";
import { useReachability } from "@/hooks/useReachability";
import { newResourceId } from "@/lib/offline/ids";
import { showErrorToast } from "@/lib/toast";
import type { Attachment } from "@/types/proto/api/attachment_service_pb";
import { useTranslate } from "@/utils/i18n";
import { uploadService } from "../services/uploadService";

function PairingForm() {
  const t = useTranslate();
  const { bind } = useFnOSBinding();
  const [code, setCode] = useState("");
  const { errors, set, clear } = useFieldErrors<"code">();
  const canSubmit = !bind.isPending && code.trim().length === 16;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        clear("code");
        bind.mutate(code.trim(), {
          onSuccess: () => setCode(""),
          onError: (error) => {
            const key = fnosErrorKey(error, "bind");
            if (key === "fnos.error-code-invalid") set("code", t(key));
            else showErrorToast(`fnOS · ${t(key)}`);
          },
        });
      }}
    >
      <Field.Root className="min-w-0" invalid={Boolean(errors.code)}>
        <Field.Label>{t("fnos.pair")}</Field.Label>
        <div className="flex max-w-md items-center gap-2">
          <Input
            className="min-w-0 flex-1"
            autoComplete="off"
            maxLength={16}
            spellCheck={false}
            value={code}
            disabled={bind.isPending}
            onChange={(event) => {
              setCode(event.target.value);
              clear("code");
            }}
          />
          <Button type="submit" variant="primary" disabled={!canSubmit}>
            {t("fnos.bind")}
          </Button>
        </div>
        {errors.code && <Field.Error match>{errors.code}</Field.Error>}
      </Field.Root>
    </form>
  );
}

function Preview({ item }: { item: GatewayItem }) {
  const t = useTranslate();
  const preview = useFnOSPreview(item);
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const target = image.current;
    if (!target || !preview.data) return;
    const src = URL.createObjectURL(preview.data);
    target.src = src;
    return () => {
      target.removeAttribute("src");
      URL.revokeObjectURL(src);
    };
  }, [preview.data]);
  if (preview.isError) {
    return (
      <div className="flex aspect-square w-full flex-col items-center justify-center gap-1 bg-mu-surface text-mu-text-secondary">
        <ImageOffIcon className="mu-icon" />
        <span className="mu-caption">{t("fnos.unavailable")}</span>
      </div>
    );
  }
  return <img alt={item.name} ref={image} className="aspect-square w-full object-cover" />;
}

/**
 * The fnOS gateway picker lists visible images newest first and lets users
 * insert them as attachments or external links. Unlinked users can pair here.
 */
export function FnOSGatewayDialog({
  onClose,
  onAdd,
  onInsertLinks,
}: {
  onClose: () => void;
  onAdd: (items: Attachment[]) => void;
  onInsertLinks: (links: { name: string; url: string }[]) => void;
}) {
  const t = useTranslate();
  const online = useReachability() === "online";
  const [chosen, setChosen] = useState<GatewayItem[]>([]);
  const [mode, setMode] = useState<"attachments" | "links">("attachments");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const libraryScroll = useRef<HTMLDivElement>(null);
  const libraryEnd = useRef<HTMLDivElement>(null);
  const { capabilities, library, bound } = useFnOSLibrary();
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = library;
  // A changing library can return the same item on adjacent offset pages.
  const items = useMemo(() => {
    const byRef = new Map<string, GatewayItem>();
    for (const page of data?.pages ?? []) {
      for (const item of page.items) byRef.set(item.ref, item);
    }
    return Array.from(byRef.values());
  }, [data]);
  const needsPairing = !capabilities.isError && capabilities.data?.bound === false;
  const pending = busy || uploading;
  const nextOffset = hasNextPage && data?.pages.at(-1)?.next;
  const observeEnd = bound && online && !pending && !isFetching && !library.isError;
  const supportsObserver = typeof IntersectionObserver !== "undefined";
  useEffect(() => {
    const root = libraryScroll.current;
    const end = libraryEnd.current;
    if (!supportsObserver || !observeEnd || !nextOffset || !root || !end) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void fetchNextPage({ cancelRefetch: false });
      },
      { root, rootMargin: "0px 0px 160px" },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, nextOffset, observeEnd, supportsObserver]);
  const canLink = capabilities.data?.direct === true;
  const error = (cause?: unknown) => showErrorToast(`fnOS · ${t(cause ? fnosErrorKey(cause) : "fnos.error-item")}`);
  const confirm = async () => {
    if (!chosen.length) return;
    setBusy(true);
    const failed: GatewayItem[] = [];
    let failure: unknown;
    try {
      if (mode === "links") {
        const links: { name: string; url: string }[] = [];
        for (const item of chosen) {
          try {
            const link = await referenceFnOSDirect(item);
            links.push({ name: item.name, url: link.url });
          } catch (cause) {
            failure = cause;
            failed.push(item);
          }
        }
        if (links.length) onInsertLinks(links);
      } else {
        const added: Attachment[] = [];
        for (const item of chosen) {
          try {
            added.push(await referenceFnOSPhoto(item));
          } catch (cause) {
            failure = cause;
            failed.push(item);
          }
        }
        if (added.length) onAdd(added);
      }
    } finally {
      setBusy(false);
      setChosen(failed);
      if (failed.length) error(failure);
      else onClose();
    }
  };
  // Uploading from the device: the file lands in the gateway upload folder and
  // the memo embeds the gateway's link to that file. The link stays on the
  // uploaded file; it never switches to a photos-index record.
  const uploadAndLink = async (files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    const links: { name: string; url: string }[] = [];
    let failed = 0;
    let failure: unknown;
    try {
      for (const file of files) {
        try {
          const attachment = await uploadService.uploadFile({ file, attachmentId: newResourceId(), previewUrl: "" });
          const link = await referenceFnOSAttachmentDirect(attachment.name);
          links.push({ name: file.name, url: link.url });
        } catch (cause) {
          failure = cause;
          failed += 1;
        }
      }
      if (links.length) onInsertLinks(links);
      if (failed) error(failure);
      else onClose();
    } finally {
      setUploading(false);
    }
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && onClose()}>
      <Dialog.Popup
        className="max-h-[calc(100dvh-3rem)]"
        style={{ "--mu-dialog-width": "min(80rem, 92vw)" } as CSSProperties}
        closeLabel={t("common.close")}
      >
        <Dialog.Title>{t("fnos.title")}</Dialog.Title>
        <Dialog.Description>{t(needsPairing ? "fnos.account-unlinked" : "fnos.timeline")}</Dialog.Description>
        {capabilities.isLoading && <Spinner label={t("editor.blocks.loading")} />}
        {capabilities.isError && (
          <div role="alert" className="flex items-center gap-2">
            <span className="mu-body">{t(fnosErrorKey(capabilities.error))}</span>
            <Button variant="neutral" onClick={() => capabilities.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        )}
        {needsPairing && <PairingForm />}
        {bound && (
          <>
            {library.isLoading && <Spinner label={t("editor.blocks.loading")} />}
            {library.isError && !isFetchNextPageError && (
              <div role="alert" className="flex items-center gap-2">
                <span className="mu-body">{t(fnosErrorKey(library.error))}</span>
                <Button variant="neutral" onClick={() => library.refetch()}>
                  {t("common.retry")}
                </Button>
              </div>
            )}
            <div
              ref={libraryScroll}
              role="region"
              aria-label={t("fnos.timeline")}
              className="my-2 max-h-[70dvh] min-h-0 overflow-y-auto overscroll-contain"
            >
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-5 md:grid-cols-6">
                {items.map((item) => {
                  const active = chosen.some((x) => x.ref === item.ref);
                  return (
                    <button
                      type="button"
                      key={item.ref}
                      className="mu-focus relative overflow-hidden rounded-mu-md border border-transparent"
                      aria-pressed={active}
                      disabled={pending}
                      onClick={() => setChosen(active ? chosen.filter((x) => x.ref !== item.ref) : [...chosen, item])}
                    >
                      <Preview item={item} />
                      {active && (
                        <span className="absolute top-1 right-1 rounded-full bg-mu-surface p-1">
                          <CheckIcon className="mu-icon" />
                        </span>
                      )}
                      <span className="mu-caption block truncate">{item.name}</span>
                      {item.variant === "preview" && <span className="mu-caption">{t("fnos.preview")}</span>}
                    </button>
                  );
                })}
              </div>
              {data && !items.length && !hasNextPage && !library.isError && (
                <p className="mu-body text-mu-text-secondary">{t("message.no-data")}</p>
              )}
              {hasNextPage && <div ref={libraryEnd} aria-hidden="true" className="h-px" />}
              {library.isFetchingNextPage && (
                <div className="flex justify-center py-2">
                  <Spinner label={t("editor.blocks.loading")} />
                </div>
              )}
              {(isFetchNextPageError || (!supportsObserver && hasNextPage && !library.isFetchingNextPage)) && (
                <div className="flex flex-wrap items-center justify-center gap-2 py-2">
                  {isFetchNextPageError && (
                    <span role="alert" className="mu-body">
                      {t(fnosErrorKey(library.error))}
                    </span>
                  )}
                  <Button
                    variant="neutral"
                    disabled={pending || !online || isFetching}
                    onClick={() => fetchNextPage({ cancelRefetch: false })}
                  >
                    {t(isFetchNextPageError ? "common.retry" : "memo.load-more")}
                  </Button>
                </div>
              )}
            </div>
            <Dialog.Footer className="shrink-0">
              <div className="flex flex-wrap items-center gap-1">
                <Button variant={mode === "attachments" ? "primary" : "neutral"} disabled={pending} onClick={() => setMode("attachments")}>
                  {t("fnos.mode-attachments")}
                </Button>
                <Button variant={mode === "links" ? "primary" : "neutral"} disabled={pending || !canLink} onClick={() => setMode("links")}>
                  {t("fnos.mode-links")}
                </Button>
                {mode === "links" && (
                  <>
                    <Button variant="neutral" disabled={pending} icon={<UploadIcon />} onClick={() => uploadInput.current?.click()}>
                      {t("fnos.upload-link")}
                    </Button>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      ref={uploadInput}
                      onChange={(event) => {
                        const files = Array.from(event.target.files ?? []);
                        event.target.value = "";
                        void uploadAndLink(files);
                      }}
                    />
                  </>
                )}
              </div>
              <Button variant="primary" disabled={pending || !online || !chosen.length} onClick={confirm}>
                {t("common.add")} ({chosen.length})
              </Button>
              {busy && <Spinner label={t("editor.blocks.loading")} />}
            </Dialog.Footer>
            {mode === "links" && <p className="mu-caption text-mu-text-secondary">{t("fnos.link-hint")}</p>}
          </>
        )}
      </Dialog.Popup>
    </Dialog.Root>
  );
}
