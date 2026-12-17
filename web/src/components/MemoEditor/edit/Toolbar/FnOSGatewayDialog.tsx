import { Button, Dialog, Spinner } from "@usememos/ui";
import { CheckIcon, FolderIcon, ImageOffIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  type GatewayItem,
  type PhotoScope,
  referenceFnOSAttachmentDirect,
  referenceFnOSDirect,
  referenceFnOSPhoto,
  useFnOSGateway,
  useFnOSPreview,
} from "@/hooks/useFnOSGateway";
import { useReachability } from "@/hooks/useReachability";
import { newResourceId } from "@/lib/offline/ids";
import { showErrorToast } from "@/lib/toast";
import type { Attachment } from "@/types/proto/api/attachment_service_pb";
import { useTranslate } from "@/utils/i18n";
import { uploadService } from "../services/uploadService";

function Preview({ dir, item }: { dir: string; item: GatewayItem }) {
  const t = useTranslate();
  const preview = useFnOSPreview(dir, item);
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
 * Pure picker for the fnOS gateway: choose existing images from albums, the
 * shared list or authorized folders, then insert them either as attachments or
 * as external links that keep the picture on fnOS. Uploads no longer happen
 * here — the normal attachment upload follows the instance's default storage.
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
  const labels = {
    mine: t("fnos.mine"),
    shared: t("fnos.shared"),
    directories: t("fnos.directories"),
  };
  const online = useReachability() === "online";
  const [folder, setFolder] = useState<GatewayItem>();
  const [pages, setPages] = useState([0]);
  const [chosen, setChosen] = useState<GatewayItem[]>([]);
  const [mode, setMode] = useState<"attachments" | "links">("attachments");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [selectedScope, setScope] = useState<PhotoScope>();
  const { capabilities, folders, photos, scope, configured } = useFnOSGateway(folder?.ref ?? "", pages.at(-1) ?? 0, selectedScope);
  const bound = capabilities.data?.bound;
  const pending = busy || uploading;
  const canLink = capabilities.data?.direct === true;
  const error = () => showErrorToast(`fnOS · ${t("common.error-occurred")}`);
  const reset = () => {
    setFolder(undefined);
    setPages([0]);
    setChosen([]);
  };
  const confirm = async () => {
    if (!folder) return;
    setBusy(true);
    const failed: GatewayItem[] = [];
    try {
      if (mode === "links") {
        const links: { name: string; url: string }[] = [];
        for (const item of chosen) {
          try {
            const link = await referenceFnOSDirect(folder.ref, item);
            links.push({ name: item.name, url: link.url });
          } catch {
            failed.push(item);
          }
        }
        if (links.length) onInsertLinks(links);
      } else {
        const added: Attachment[] = [];
        for (const item of chosen) {
          try {
            added.push(await referenceFnOSPhoto(folder.ref, item));
          } catch {
            failed.push(item);
          }
        }
        if (added.length) onAdd(added);
      }
    } finally {
      setBusy(false);
      setChosen(failed);
      if (failed.length) error();
      else onClose();
    }
  };
  // Uploading from the device keeps the same outcome as picking an indexed
  // photo: the file lands in the gateway upload folder and the memo embeds the
  // gateway's own link. Once the photos app indexes the file, that link follows
  // the indexed source instead of the raw path.
  const uploadAndLink = async (files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    const links: { name: string; url: string }[] = [];
    let failed = 0;
    try {
      for (const file of files) {
        try {
          const attachment = await uploadService.uploadFile({ file, attachmentId: newResourceId(), previewUrl: "" });
          const link = await referenceFnOSAttachmentDirect(attachment.name);
          links.push({ name: file.name, url: link.url });
        } catch {
          failed += 1;
        }
      }
      if (links.length) onInsertLinks(links);
      if (failed) error();
      else onClose();
    } finally {
      setUploading(false);
    }
  };
  const listing = folder ? photos : folders;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && onClose()}>
      <Dialog.Popup className="w-lg" closeLabel={t("common.close")}>
        <Dialog.Title>fnOS NAS</Dialog.Title>
        <Dialog.Description>{labels[scope]}</Dialog.Description>
        {capabilities.isLoading && <Spinner label={t("editor.blocks.loading")} />}
        {capabilities.isError && (
          <Button variant="neutral" onClick={() => capabilities.refetch()}>
            {t("common.retry")}
          </Button>
        )}
        {bound === false && (
          <div className="grid gap-3">
            <p className="mu-body">{t("fnos.settings-hint")}</p>
            <div className="flex justify-end">
              <Button variant="neutral" onClick={onClose}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        )}
        {bound && (
          <>
            {configured && !folder && (
              <div className="flex flex-wrap gap-1">
                {(["mine", "shared", "directories"] as const).map((tab) => (
                  <Button
                    key={tab}
                    variant={tab === scope ? "primary" : "neutral"}
                    disabled={pending}
                    onClick={() => {
                      reset();
                      setScope(tab);
                    }}
                  >
                    {labels[tab]}
                  </Button>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              {folder ? (
                <Button variant="neutral" onClick={reset} disabled={pending}>
                  ‹ {folder.name}
                </Button>
              ) : (
                <span className="mu-caption text-mu-text-secondary">{capabilities.data?.writable ? t("fnos.writable-ready") : t("fnos.writable-missing")}</span>
              )}
            </div>
            {listing.isLoading && <Spinner label={t("editor.blocks.loading")} />}
            {listing.isError && (
              <>
                <p role="alert" className="mu-body">
                  {t("fnos.unavailable")}
                </p>
                <Button variant="neutral" onClick={() => listing.refetch()}>
                  {t("common.retry")}
                </Button>
              </>
            )}
            <div className="my-2 max-h-[45vh] overflow-y-auto">
              {!folder ? (
                <div className="grid gap-1">
                  {folders.data?.items.map((item) => (
                    <Button
                      key={item.ref}
                      icon={<FolderIcon />}
                      variant="neutral"
                      disabled={pending || item.supported === false}
                      onClick={() => {
                        setFolder(item);
                        setPages([0]);
                      }}
                    >
                      {item.name} {item.supported === false && t("fnos.unavailable")}
                    </Button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {photos.data?.items.map((item) => {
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
                        <Preview dir={folder.ref} item={item} />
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
              )}
              {listing.data?.items.length === 0 && <p className="mu-body text-mu-text-secondary">{t("message.no-data")}</p>}
            </div>
            <Dialog.Footer>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant={mode === "attachments" ? "primary" : "neutral"}
                  disabled={pending}
                  onClick={() => setMode("attachments")}
                >
                  {t("fnos.mode-attachments")}
                </Button>
                <Button
                  variant={mode === "links" ? "primary" : "neutral"}
                  disabled={pending || !canLink}
                  onClick={() => setMode("links")}
                >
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
              {(folder || pages.length > 1 || !!listing.data?.next) && (
                <>
                  <Button variant="neutral" disabled={pending || pages.length <= 1} onClick={() => setPages(pages.slice(0, -1))}>
                    {t("common.previous")}
                  </Button>
                  <Button
                    variant="neutral"
                    disabled={pending || !listing.data?.next}
                    onClick={() => listing.data?.next && setPages([...pages, listing.data.next])}
                  >
                    {t("common.next")}
                  </Button>
                  {folder && (
                    <Button variant="primary" disabled={pending || !online || !chosen.length} onClick={confirm}>
                      {t("common.add")} ({chosen.length})
                    </Button>
                  )}
                </>
              )}
              {busy && <Spinner label={t("editor.blocks.loading")} />}
            </Dialog.Footer>
            {mode === "links" && <p className="mu-caption text-mu-text-secondary">{t("fnos.link-hint")}</p>}
          </>
        )}
      </Dialog.Popup>
    </Dialog.Root>
  );
}
