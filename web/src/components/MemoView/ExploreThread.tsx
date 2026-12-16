import { Button, Popover, Spinner } from "@usememos/ui";
import { BookmarkIcon, MessageCircleIcon, ReplyIcon, ThumbsUpIcon } from "lucide-react";
import { useState } from "react";
import { MemoEditor, preloadMemoEditing } from "@/components/MemoEditor";
import { useReactionActions, useReactionGroups } from "@/components/MemoReactionListView/hooks";
import { useResolvedUser } from "@/contexts/MentionResolutionContext";
import useCurrentUser from "@/hooks/useCurrentUser";
import { useInfiniteMemoComments, useUpdateMemo } from "@/hooks/useMemoQueries";
import { useNearViewport } from "@/hooks/useNearViewport";
import { usePendingComments, usePendingMemo } from "@/hooks/useOutbox";
import { useReachability } from "@/hooks/useReachability";
import { handleError } from "@/lib/error";
import { extractMemoIdFromName, extractUsernameFromName } from "@/lib/resource-names";
import { showErrorToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { State } from "@/types/proto/api/common_pb";
import type { Memo } from "@/types/proto/api/memo_service_pb";
import { useTranslate } from "@/utils/i18n";
import MemoView from "./MemoView";
import { useMemoViewContext } from "./MemoViewContext";

const LIKE = "👍";

function LikeList({ likes }: { likes: { names: string[]; reactions: Memo["reactions"] } }) {
  const t = useTranslate();
  return (
    <Popover.Root>
      <Popover.Trigger render={<Button variant="ghost" size="sm" icon={<ThumbsUpIcon />} />}>
        <span className="tabular-nums">{likes.names.length}</span>
        <span className="mu-visually-hidden">{t("feed.like")}</span>
      </Popover.Trigger>
      <Popover.Popup align="start" aria-label={t("feed.like")}>
        <ul className="max-h-60 overflow-auto px-2 py-1">
          {likes.reactions.map((reaction, index) => (
            <li key={reaction.creator} className="mu-body wrap-anywhere py-1">
              {likes.names[index]}
            </li>
          ))}
        </ul>
      </Popover.Popup>
    </Popover.Root>
  );
}

export function ThreadComment({ comment, parentPage, replyTo }: { comment: Memo; parentPage?: string; replyTo?: string }) {
  const t = useTranslate();
  const user = useCurrentUser();
  const creator = useResolvedUser(comment.creator);
  const [writing, setWriting] = useState(false);
  const { ref, isNearViewport } = useNearViewport<HTMLDivElement>();
  const pendingComment = usePendingMemo(comment.name);
  const pending = usePendingComments(comment.name);
  const query = useInfiniteMemoComments(comment.name, {
    enabled: !pendingComment && isNearViewport && (comment.commentCount > 0 || writing || pending.length > 0),
    pageSize: 3,
  });
  const replies = query.data ?? [];
  const unsent = pending.filter((item) => !replies.some((reply) => reply.name === item.name));
  const canReply = user?.state === State.NORMAL && comment.state === State.NORMAL && !pendingComment;
  const author = creator?.displayName || creator?.username || extractUsernameFromName(comment.creator);

  return (
    <div ref={ref} id={extractMemoIdFromName(comment.name)} className="w-full min-w-0">
      <div className="py-1">
        {replyTo && (
          <div className="mu-caption flex items-center gap-1 text-mu-text-secondary">
            <ReplyIcon className="mu-icon-xs shrink-0" />
            <span className="wrap-anywhere">@{replyTo}</span>
          </div>
        )}
        <MemoView memo={comment} parentPage={parentPage} showCreator compact inlineComment />
        {canReply && (
          <Button variant="ghost" size="sm" icon={<ReplyIcon />} aria-expanded={writing} onClick={() => setWriting(!writing)}>
            {t("editor.comment")}
          </Button>
        )}
        {canReply && writing && (
          <MemoEditor
            draft={{ parent: comment.name }}
            autoFocus
            placeholder={t("editor.add-your-comment-here")}
            onCancel={() => setWriting(false)}
            onConfirm={() => setWriting(false)}
          />
        )}
      </div>
      {[...unsent, ...replies].map((reply) => (
        <ThreadComment key={reply.name} comment={reply} parentPage={parentPage} replyTo={author} />
      ))}
      {(query.hasNextPage || query.isError) && (
        <Button
          variant="ghost"
          size="sm"
          loading={query.isFetching}
          onClick={() => (query.isError && !query.isFetchNextPageError ? query.refetch() : query.fetchNextPage())}
        >
          {t(query.isError ? "common.retry" : "memo.load-more")}
        </Button>
      )}
    </div>
  );
}

export default function ExploreThread({ actionsOnly = false }: { actionsOnly?: boolean }) {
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
    enabled: !actionsOnly && isNearViewport && (memo.commentCount > 0 || writing || pending.length > 0),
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
          </Button>
          {likes && <LikeList likes={likes} />}
          {!actionsOnly && (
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
          )}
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
      {!currentUser && likes && <LikeList likes={likes} />}
      {!actionsOnly && (count > 0 || query.isError) && (
        <section className="w-full min-w-0 divide-y divide-mu-line/70 rounded-mu-md bg-mu-well px-3" aria-label={t("memo.comment.self")}>
          {isNearViewport && count > 0 && query.isLoading && <Spinner label={t("editor.blocks.loading")} />}
          {[...unsent, ...comments].map((comment) => (
            <ThreadComment key={comment.name} comment={comment} parentPage={parentPage} />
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
