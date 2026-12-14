import { Button, Spinner } from "@usememos/ui";
import { BookmarkIcon, MessageCircleIcon, ThumbsUpIcon } from "lucide-react";
import { useState } from "react";
import { MemoEditor, preloadMemoEditing } from "@/components/MemoEditor";
import { useReactionActions, useReactionGroups } from "@/components/MemoReactionListView/hooks";
import { useInfiniteMemoComments, useUpdateMemo } from "@/hooks/useMemoQueries";
import { useNearViewport } from "@/hooks/useNearViewport";
import { usePendingComments } from "@/hooks/useOutbox";
import { useReachability } from "@/hooks/useReachability";
import { handleError } from "@/lib/error";
import { showErrorToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useTranslate } from "@/utils/i18n";
import MemoView from "./MemoView";
import { useMemoViewContext } from "./MemoViewContext";

const LIKE = "👍";
const names = new Intl.ListFormat(undefined, { type: "unit" });

export default function ExploreThread() {
  const t = useTranslate();
  const { memo, currentUser, parentPage } = useMemoViewContext();
  const [writing, setWriting] = useState(false);
  const { ref, isNearViewport } = useNearViewport<HTMLDivElement>();
  const offline = useReachability() === "unreachable";
  const { canReact, canWithdraw, hasReacted, handleReactionClick, isPending } = useReactionActions({ memo });
  const liked = hasReacted(LIKE);
  const likes = useReactionGroups(memo.reactions).get(LIKE);
  const bookmark = useUpdateMemo(memo.name);
  const pending = usePendingComments(memo.name);
  const query = useInfiniteMemoComments(memo.name, {
    enabled: isNearViewport && (memo.commentCount > 0 || writing || pending.length > 0),
    pageSize: 3,
  });
  const comments = query.data ?? [];
  const unsent = pending.filter((item) => !comments.some((comment) => comment.name === item.name));
  const count = Math.max(memo.commentCount, comments.length) + unsent.length;
  const canWrite = Boolean(currentUser && (canReact || memo.creator === currentUser.name));
  const toggleBookmark = () => {
    bookmark.mutate(
      { update: { name: memo.name, bookmarked: !memo.bookmarked }, updateMask: ["bookmarked"] },
      { onError: (error) => handleError(error, showErrorToast) },
    );
  };

  return (
    <div ref={ref} className="flex w-full min-w-0 flex-col gap-2">
      {currentUser && (
        <div className="flex flex-wrap items-center gap-1 border-t border-mu-line/70 pt-2 text-mu-text-secondary">
          <Button
            variant="ghost"
            size="sm"
            icon={<ThumbsUpIcon fill={liked ? "currentColor" : "none"} />}
            aria-pressed={liked}
            className={cn(liked && "text-mu-accent")}
            disabled={offline || isPending || !(canReact || (liked && canWithdraw))}
            onClick={() => handleReactionClick(LIKE)}
          >
            {t(liked ? "feed.unlike" : "feed.like")}
            {likes && <span className="ms-1 tabular-nums">{likes.names.length}</span>}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<MessageCircleIcon />}
            aria-expanded={writing}
            disabled={!canWrite}
            onPointerEnter={preloadMemoEditing}
            onFocus={preloadMemoEditing}
            onClick={() => setWriting(!writing)}
          >
            {t("memo.comment.self")}
            {count > 0 && <span className="ms-1 tabular-nums">{count}</span>}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<BookmarkIcon fill={memo.bookmarked ? "currentColor" : "none"} />}
            className={cn("ms-auto", memo.bookmarked && "text-mu-accent")}
            aria-label={t(memo.bookmarked ? "feed.remove" : "feed.save")}
            title={t(memo.bookmarked ? "feed.remove" : "feed.save")}
            aria-pressed={memo.bookmarked}
            onClick={toggleBookmark}
            disabled={offline || bookmark.isPending}
          >
            <span className="hidden sm:inline">{t(memo.bookmarked ? "feed.remove" : "feed.save")}</span>
          </Button>
        </div>
      )}
      {writing && canWrite && (
        <MemoEditor
          draft={{ parent: memo.name }}
          autoFocus
          placeholder={t("editor.add-your-comment-here")}
          onCancel={() => setWriting(false)}
          onConfirm={() => setWriting(false)}
        />
      )}
      {(likes || count > 0 || query.isError) && (
        <section className="w-full min-w-0 divide-y divide-mu-line/70 rounded-mu-md bg-mu-well px-3" aria-label={t("memo.comment.self")}>
          {likes && (
            <div className="flex min-w-0 items-start gap-2 py-2 mu-caption text-mu-accent">
              <ThumbsUpIcon className="mu-icon-sm mt-0.5 shrink-0" aria-label={t("feed.like")} />
              <span className="break-words">{names.format(likes.names)}</span>
            </div>
          )}
          {isNearViewport && count > 0 && query.isLoading && <Spinner label={t("editor.blocks.loading")} />}
          {[...unsent, ...comments].map((comment) => (
            <MemoView key={comment.name} memo={comment} parentPage={parentPage} showCreator compact inlineComment />
          ))}
          {(query.hasNextPage || query.isError) && (
            <div className="py-1">
              <Button
                variant="ghost"
                size="sm"
                loading={query.isFetching}
                onClick={() => (query.isError && !query.isFetchNextPageError ? query.refetch() : query.fetchNextPage())}
              >
                {t(query.isError ? "common.retry" : "memo.load-more")}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
