import { Button, Dialog, Field, Input, Spinner } from "@usememos/ui";
import { CheckIcon, FolderIcon, ImageOffIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  fnosUploadId,
  type GatewayItem,
  type PhotoScope,
  referenceFnOSPhoto,
  useFnOSGateway,
  useFnOSPreview,
} from "@/hooks/useFnOSGateway";
import { useReachability } from "@/hooks/useReachability";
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

export function FnOSGatewayDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (items: Attachment[]) => void }) {
  const t = useTranslate();
  const labels = { mine: t("fnos.mine"), shared: t("fnos.shared"), directories: t("fnos.directories") };
  const online = useReachability() === "online";
  const [folder, setFolder] = useState<GatewayItem>();
  const [pages, setPages] = useState([0]);
  const [chosen, setChosen] = useState<GatewayItem[]>([]);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [selectedScope, setScope] = useState<PhotoScope>();
  const { capabilities, bind, folders, photos, scope, configured, status, track, subject } = useFnOSGateway(
    folder?.ref ?? "",
    pages.at(-1) ?? 0,
    selectedScope,
  );
  const bound = capabilities.data?.bound;
  const pending = busy || bind.isPending;
  const error = () => showErrorToast(`fnOS · ${t("common.error-occurred")}`);
  const reset = () => {
    setFolder(undefined);
    setPages([0]);
    setChosen([]);
  };
  const select = async () => {
    if (!folder) return;
    setBusy(true);
    const added: Attachment[] = [];
    const failed: GatewayItem[] = [];
    for (const item of chosen) {
      try {
        added.push(await referenceFnOSPhoto(folder.ref, item));
      } catch {
        failed.push(item);
      }
    }
    if (added.length) onAdd(added);
    setBusy(false);
    setChosen(failed);
    if (failed.length) error();
    else onClose();
  };
  const upload = async (local: File) => {
    setBusy(true);
    try {
      const op = await fnosUploadId(subject, local);
      const attachment = await uploadService.uploadFile({ file: local, attachmentId: op.id, previewUrl: "" });
      op.done();
      onAdd([attachment]);
      if (configured) track({ key: op.id, album: folder?.add ? folder.ref : undefined });
      else onClose();
    } catch {
      error();
    } finally {
      setBusy(false);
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
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              bind.mutate(code.trim(), { onSuccess: () => setCode(""), onError: error });
            }}
          >
            <Field.Root>
              <Field.Label>{t("fnos.pair")}</Field.Label>
              <Input autoComplete="off" maxLength={16} value={code} onChange={(e) => setCode(e.target.value)} />
            </Field.Root>
            <Button type="submit" disabled={!online || pending || code.trim().length !== 16}>
              {t("common.link")}
            </Button>
          </form>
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
                <Button variant="neutral" disabled={pending} onClick={() => bind.mutate("", { onSuccess: reset, onError: error })}>
                  {t("common.unlink")}
                </Button>
              )}
              <Button
                variant="neutral"
                disabled={!online || pending || !capabilities.data?.writable}
                icon={<UploadIcon />}
                onClick={() => file.current?.click()}
              >
                {t("fnos.upload")}
                {folder?.add && ` → ${folder.name}`}
              </Button>
              <input
                type="file"
                accept="image/*"
                hidden
                ref={file}
                onChange={(e) => {
                  const local = e.target.files?.[0];
                  e.target.value = "";
                  if (local) void upload(local);
                }}
              />
            </div>
            {configured && (status.data || status.isError || status.isLoading) && (
              <div className="flex items-center gap-2" role="status">
                <span className="mu-caption">
                  {status.isError || status.data?.album === "unknown"
                    ? t("fnos.unknown")
                    : status.data?.album === "confirmed"
                      ? t("fnos.confirmed")
                      : status.data?.catalog === "indexed" && status.data.album === "none"
                        ? t("fnos.indexed")
                        : t("fnos.waiting")}
                </span>
                <Button variant="neutral" disabled={status.isFetching} onClick={() => status.refetch()}>
                  {t("common.retry")}
                </Button>
                <Button variant="neutral" onClick={() => track()}>
                  {t("common.close")}
                </Button>
              </div>
            )}
            {listing.isLoading && <Spinner label={t("editor.blocks.loading")} />}
            {listing.isError && (
              <p role="alert" className="mu-body">
                {t("fnos.unavailable")}
              </p>
            )}
            {listing.isError && (
              <Button variant="neutral" onClick={() => listing.refetch()}>
                {t("common.retry")}
              </Button>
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
                    <Button variant="primary" disabled={pending || !online || !chosen.length} onClick={select}>
                      {t("common.add")} ({chosen.length})
                    </Button>
                  )}
                </>
              )}
              {busy && <Spinner label={t("editor.blocks.loading")} />}
            </Dialog.Footer>
          </>
        )}
      </Dialog.Popup>
    </Dialog.Root>
  );
}
