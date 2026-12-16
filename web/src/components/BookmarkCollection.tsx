import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, Input, Spinner } from "@usememos/ui";
import { BookmarkIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";
import { MemoContentView } from "@/components/MemoEditor/view/MemoContentView";
import { AttachmentGallery, AttachmentRows } from "@/components/MemoMetadata/Attachment/AttachmentListView";
import { separateAttachments } from "@/components/MemoMetadata/Attachment/attachmentHelpers";
import { memoServiceClient } from "@/connect";
import { useAuth } from "@/contexts/AuthContext";
import useCurrentUser from "@/hooks/useCurrentUser";
import { isMemoUnavailableError, memoKeys } from "@/hooks/useMemoQueries";
import { useReachability } from "@/hooks/useReachability";
import { handleError } from "@/lib/error";
import { isMemoBlurred } from "@/lib/tag";
import { showErrorToast } from "@/lib/toast";
import type { Attachment } from "@/types/proto/api/attachment_service_pb";
import type { MemoBookmarkSnapshot } from "@/types/proto/api/memo_service_pb";
import { useTranslate } from "@/utils/i18n";
import { filterInlineManagedAttachments } from "@/utils/managed-attachment";

function SavedVersion({ label, memo }: { label: string; memo: { content: string; tags: string[]; attachments?: Attachment[] } }) {
  const t = useTranslate();
  const { userTagsSetting } = useAuth();
  const [revealed, setRevealed] = useState(false);
  const { visual, audio, docs } = separateAttachments(filterInlineManagedAttachments(memo.content, memo.attachments ?? []));
  return (
    <section className="min-w-0">
      <h3 className="mb-2 mu-label">{label}</h3>
      {isMemoBlurred(memo, userTagsSetting) && !revealed ? (
        <Button variant="neutral" onClick={() => setRevealed(true)}>
          {t("memo.click-to-show-sensitive-content")}
        </Button>
      ) : (
        <>
          <MemoContentView content={memo.content} attachments={memo.attachments} />
          <AttachmentGallery visual={visual} />
          <AttachmentRows audio={audio} docs={docs} />
        </>
      )}
    </section>
  );
}

function BookmarkDetail({ snapshot, userName, onClose }: { snapshot: MemoBookmarkSnapshot; userName: string; onClose: () => void }) {
  const t = useTranslate();
  const latest = useQuery({
    queryKey: [...memoKeys.bookmarkSnapshots(), userName, "latest", snapshot.name],
    queryFn: ({ signal }) => memoServiceClient.getMemo({ name: snapshot.name }, { signal }),
    retry: false,
    refetchOnMount: "always",
    gcTime: 0,
  });
  const original = !latest.isFetching && !latest.isError && !latest.isPaused ? latest.data : undefined;
  const newer =
    original &&
    (snapshot.liveOnly ||
      original.content !== snapshot.content ||
      (original.updateTime?.seconds ?? 0n) > (snapshot.updateTime?.seconds ?? 0n));
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Popup className="w-2xl" closeLabel={t("common.close")}>
        <Dialog.Title>{t("feed.bookmarks")}</Dialog.Title>
        <div className="mt-3 flex min-w-0 flex-col gap-4">
          {!snapshot.liveOnly && <SavedVersion label={t("feed.saved-version")} memo={snapshot} />}
          {newer && (
            <div className="min-w-0 border-t border-mu-line pt-3">
              <SavedVersion label={t("feed.latest-version")} memo={original} />
            </div>
          )}
          {latest.isFetching && <Spinner label={t("resource.fetching-data")} />}
          {latest.isError && !isMemoUnavailableError(latest.error) && (
            <Button variant="ghost" onClick={() => latest.refetch()}>
              {t("common.retry")}
            </Button>
          )}
        </div>
      </Dialog.Popup>
    </Dialog.Root>
  );
}

export default function BookmarkCollection({ header }: { header?: ReactNode }) {
  const t = useTranslate();
  const user = useCurrentUser();
  const { userTagsSetting, isUserSettingsInitialized } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<MemoBookmarkSnapshot>();
  const query = useDeferredValue(search.trim());
  const offline = useReachability() === "unreachable";
  const snapshots = useInfiniteQuery({
    queryKey: [...memoKeys.bookmarkSnapshots(), user?.name, "list", query],
    queryFn: ({ pageParam, signal }) => memoServiceClient.listMemoBookmarkSnapshots({ query, pageToken: pageParam }, { signal }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextPageToken || undefined,
    enabled: Boolean(user),
  });
  const remove = useMutation({
    mutationFn: (name: string) => memoServiceClient.deleteMemoBookmarkSnapshot({ name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: memoKeys.all }),
    onError: (error) => handleError(error, showErrorToast),
  });
  if (!user) return null;
  const items = isUserSettingsInitialized ? (snapshots.data?.pages.flatMap((page) => page.snapshots) ?? []) : [];
  const loading = snapshots.isLoading || !isUserSettingsInitialized;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-2">
      {header}
      <Input
        type="search"
        aria-label={t("common.search")}
        placeholder={t("common.search")}
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        className="mb-3"
      />
      {loading && <Spinner label={t("resource.fetching-data")} />}
      {!items.length && !loading && !snapshots.isError && !snapshots.hasNextPage && (
        <p className="mu-body text-mu-text-secondary">{t("feed.empty")}</p>
      )}
      {items.map((snapshot) => (
        <article key={snapshot.name} className="mb-2 rounded-mu-md border border-mu-line bg-mu-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="mu-label truncate">{snapshot.creatorName}</span>
            {snapshot.createTime && (
              <time className="mu-caption text-mu-text-secondary">{timestampDate(snapshot.createTime).toLocaleDateString()}</time>
            )}
          </div>
          <button
            type="button"
            className="mu-body mu-focus my-1 block w-full rounded-mu-sm border border-transparent py-1 text-start"
            onClick={() => setSelected(snapshot)}
          >
            <span className="line-clamp-3 wrap-anywhere whitespace-pre-wrap">
              {isMemoBlurred(snapshot, userTagsSetting)
                ? t("memo.click-to-show-sensitive-content")
                : snapshot.content.slice(0, 600) || t("feed.bookmarks")}
            </span>
          </button>
          <Button
            variant="ghost"
            size="sm"
            icon={snapshot.liveOnly ? <BookmarkIcon /> : <Trash2Icon />}
            disabled={offline || remove.isPending}
            onClick={() => remove.mutate(snapshot.name)}
          >
            {t(snapshot.liveOnly ? "feed.remove" : "common.delete")}
          </Button>
        </article>
      ))}
      {(snapshots.hasNextPage || snapshots.isError) && (
        <Button
          variant="neutral"
          loading={snapshots.isFetching}
          onClick={() => (snapshots.isError ? snapshots.refetch() : snapshots.fetchNextPage())}
        >
          {t(snapshots.isError ? "common.retry" : "memo.load-more")}
        </Button>
      )}
      {selected && <BookmarkDetail key={selected.name} snapshot={selected} userName={user.name} onClose={() => setSelected(undefined)} />}
    </div>
  );
}
