import { useMutation } from "@tanstack/react-query";
import { Button, Dialog, Input, Spinner } from "@usememos/ui";
import { FolderIcon, ImageIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type FnOSPhotoEntry, uploadFnOSImage, useFnOSDirectory, useFnOSImage, useFnOSSearch } from "@/hooks/useFnOSPhotos";
import { useReachability } from "@/hooks/useReachability";
import { showErrorToast } from "@/lib/toast";
import { useTranslate } from "@/utils/i18n";

const photoFormats = "image/jpeg,image/png,image/gif,image/webp";
const nativePhotoFormats = `${photoFormats},.heic,.heif,.avif`;
const directoryPageSize = 100;
const joinPath = (parts: string[], name: string) => [...parts, name].join("/");

function PhotoPreview({ file }: { file: File }) {
  const imageRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const src = URL.createObjectURL(file);
    image.src = src;
    return () => {
      image.removeAttribute("src");
      URL.revokeObjectURL(src);
    };
  }, [file]);
  return <img ref={imageRef} alt={file.name} className="max-h-48 w-full object-contain" />;
}

export function FnOSPhotoDialog({
  native,
  canUpload,
  onClose,
  onAdd,
}: {
  native: boolean;
  canUpload: boolean;
  onClose: () => void;
  onAdd: (file: File) => void;
}) {
  const t = useTranslate();
  const reachable = useReachability() === "online";
  const [folders, setFolders] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [selected, setSelected] = useState<FnOSPhotoEntry>();
  const uploadInput = useRef<HTMLInputElement>(null);
  const directory = useFnOSDirectory(folders.join("/"), offset);
  const search = useFnOSSearch(submittedQuery);
  const listing = submittedQuery ? search : directory;
  const paginated = native && !submittedQuery;
  const entries = paginated ? listing.data?.slice(0, directoryPageSize) : listing.data;
  const image = useFnOSImage(joinPath(folders, selected?.name ?? ""), selected?.name ?? "", selected?.photoId);
  const upload = useMutation({
    mutationFn: uploadFnOSImage,
    networkMode: "always",
    onSuccess: onAdd,
    onError: () => showErrorToast(`fnOS · ${t("common.error-occurred")}`),
  });

  const navigate = (next: string[]) => {
    setSelected(undefined);
    setOffset(0);
    setFolders(next);
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !upload.isPending && onClose()}>
      <Dialog.Popup closeLabel={t("common.close")} className="w-lg">
        <Dialog.Title>fnOS NAS</Dialog.Title>
        <Dialog.Description className="mu-visually-hidden">{t("editor.insert-menu.add-attachment")}</Dialog.Description>
        {native && (
          <form
            className="my-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSelected(undefined);
              setSubmittedQuery(query.trim());
            }}
          >
            <Input aria-label={t("common.search")} value={query} onChange={(event) => setQuery(event.target.value)} maxLength={160} />
            <Button type="submit" variant="neutral" disabled={!reachable || !query.trim()}>
              {t("common.search")}
            </Button>
            {submittedQuery && (
              <Button
                type="button"
                variant="neutral"
                onClick={() => {
                  setQuery("");
                  setSubmittedQuery("");
                  setSelected(undefined);
                }}
              >
                {t("common.clear")}
              </Button>
            )}
          </form>
        )}
        {!submittedQuery && (
          <nav className="flex flex-wrap gap-1" aria-label="fnOS">
            {["fnOS", ...folders].map((name, index) => (
              <Button
                key={folders.slice(0, index).join("/")}
                variant="neutral"
                size="sm"
                aria-current={index === folders.length ? "location" : undefined}
                disabled={upload.isPending || index === folders.length}
                onClick={() => navigate(folders.slice(0, index))}
              >
                {name}
              </Button>
            ))}
          </nav>
        )}
        <div className="my-2 max-h-48 overflow-y-auto">
          {(!reachable || listing.isError) && (
            <Button variant="neutral" onClick={() => listing.refetch()} disabled={!reachable}>
              {t("common.retry")}
            </Button>
          )}
          {reachable && listing.isLoading && <Spinner label={t("editor.blocks.loading")} />}
          {entries?.length === 0 && <p className="mu-body text-mu-text-secondary">{t("message.no-data")}</p>}
          {entries?.map((entry) => (
            <Button
              key={entry.photoId ?? entry.name}
              variant="neutral"
              size="sm"
              className="w-full min-w-0 justify-start"
              icon={entry.directory ? <FolderIcon /> : <ImageIcon />}
              aria-pressed={entry.directory ? undefined : selected === entry}
              disabled={upload.isPending}
              onClick={() => (entry.directory ? navigate([...folders, entry.name]) : setSelected(entry))}
            >
              <span className="truncate">{entry.name}</span>
            </Button>
          ))}
        </div>
        {paginated && (offset > 0 || (listing.data?.length ?? 0) > directoryPageSize) && (
          <div className="mb-2 flex justify-end gap-2">
            <Button
              variant="neutral"
              size="sm"
              disabled={offset === 0}
              onClick={() => {
                setOffset(Math.max(0, offset - directoryPageSize));
                setSelected(undefined);
              }}
            >
              {t("common.previous")}
            </Button>
            <Button
              variant="neutral"
              size="sm"
              disabled={(listing.data?.length ?? 0) <= directoryPageSize}
              onClick={() => {
                setOffset(offset + directoryPageSize);
                setSelected(undefined);
              }}
            >
              {t("common.next")}
            </Button>
          </div>
        )}
        {image.isLoading && <Spinner label={t("editor.blocks.loading")} />}
        {image.isError && (
          <Button variant="neutral" onClick={() => image.refetch()} disabled={!reachable}>
            {t("common.retry")}
          </Button>
        )}
        {image.data && <PhotoPreview file={image.data} />}
        {canUpload && (
          <input
            type="file"
            className="hidden"
            ref={uploadInput}
            accept={native ? nativePhotoFormats : photoFormats}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) upload.mutate({ file, path: native ? "" : folders.join("/") });
            }}
          />
        )}
        <Dialog.Footer>
          {canUpload && (
            <Button
              variant="neutral"
              icon={upload.isPending ? <Spinner label={t("editor.blocks.loading")} /> : <UploadIcon />}
              disabled={!reachable || upload.isPending}
              onClick={() => uploadInput.current?.click()}
            >
              {t("setting.memo-export.import-label")}
            </Button>
          )}
          <Button variant="primary" disabled={!image.data || upload.isPending} onClick={() => image.data && onAdd(image.data)}>
            {t("editor.insert-menu.add-attachment")}
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
