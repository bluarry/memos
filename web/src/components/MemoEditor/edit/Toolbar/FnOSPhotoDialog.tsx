import { useMutation } from "@tanstack/react-query";
import { Button, Dialog, Spinner } from "@usememos/ui";
import { FolderIcon, ImageIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { uploadFnOSImage, useFnOSDirectory, useFnOSImage } from "@/hooks/useFnOSPhotos";
import { useReachability } from "@/hooks/useReachability";
import { showErrorToast } from "@/lib/toast";
import { useTranslate } from "@/utils/i18n";

const photoFormats = "image/jpeg,image/png,image/gif,image/webp";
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

export function FnOSPhotoDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (file: File) => void }) {
  const t = useTranslate();
  const reachable = useReachability() === "online";
  const [folders, setFolders] = useState<string[]>([]);
  const [selected, setSelected] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);
  const directory = useFnOSDirectory(folders.join("/"));
  const image = useFnOSImage(joinPath(folders, selected), selected);
  const upload = useMutation({
    mutationFn: uploadFnOSImage,
    networkMode: "always",
    onSuccess: onAdd,
    onError: () => showErrorToast(`fnOS · ${t("common.error-occurred")}`),
  });

  const navigate = (next: string[]) => {
    setSelected("");
    setFolders(next);
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !upload.isPending && onClose()}>
      <Dialog.Popup closeLabel={t("common.close")} className="w-lg">
        <Dialog.Title>fnOS NAS</Dialog.Title>
        <Dialog.Description className="mu-visually-hidden">{t("editor.insert-menu.add-attachment")}</Dialog.Description>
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
        <div className="my-2 max-h-48 overflow-y-auto">
          {(!reachable || directory.isError) && (
            <Button variant="neutral" onClick={() => directory.refetch()} disabled={!reachable}>
              {t("common.retry")}
            </Button>
          )}
          {reachable && directory.isLoading && <Spinner label={t("editor.blocks.loading")} />}
          {directory.data?.length === 0 && <p className="mu-body text-mu-text-secondary">{t("message.no-data")}</p>}
          {directory.data?.map(({ name, directory: isFolder }) => (
            <Button
              key={name}
              variant="neutral"
              size="sm"
              className="w-full min-w-0 justify-start"
              icon={isFolder ? <FolderIcon /> : <ImageIcon />}
              aria-pressed={isFolder ? undefined : selected === name}
              disabled={upload.isPending}
              onClick={() => (isFolder ? navigate([...folders, name]) : setSelected(name))}
            >
              <span className="truncate">{name}</span>
            </Button>
          ))}
        </div>
        {image.isLoading && <Spinner label={t("editor.blocks.loading")} />}
        {image.isError && (
          <Button variant="neutral" onClick={() => image.refetch()} disabled={!reachable}>
            {t("common.retry")}
          </Button>
        )}
        {image.data && <PhotoPreview file={image.data} />}
        <input
          type="file"
          className="hidden"
          ref={uploadInput}
          accept={photoFormats}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) upload.mutate({ file, path: folders.join("/") });
          }}
        />
        <Dialog.Footer>
          <Button
            variant="neutral"
            icon={upload.isPending ? <Spinner label={t("editor.blocks.loading")} /> : <UploadIcon />}
            disabled={!reachable || upload.isPending}
            onClick={() => uploadInput.current?.click()}
          >
            {t("setting.memo-export.import-label")}
          </Button>
          <Button variant="primary" disabled={!image.data || upload.isPending} onClick={() => image.data && onAdd(image.data)}>
            {t("editor.insert-menu.add-attachment")}
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
