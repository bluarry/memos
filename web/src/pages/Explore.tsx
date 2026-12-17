import { Button } from "@usememos/ui";
import { BookmarkIcon, PenLineIcon, Rows3Icon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import BookmarkCollection from "@/components/BookmarkCollection";
import { MemoEditor, preloadMemoEditing } from "@/components/MemoEditor";
import MemoView from "@/components/MemoView";
import ExploreThread from "@/components/MemoView/ExploreThread";
import PagedMemoList, { EmptyLine, getMemoKey } from "@/components/PagedMemoList";
import { useAuth } from "@/contexts/AuthContext";
import { NewMemoProvider } from "@/contexts/NewMemoContext";
import { useSpaceContext } from "@/contexts/SpaceContext";
import { useMemoFilters, useMemoSorting } from "@/hooks";
import useCurrentUser from "@/hooks/useCurrentUser";
import { State } from "@/types/proto/api/common_pb";
import { useTranslate } from "@/utils/i18n";

export default function Explore() {
  const t = useTranslate();
  const user = useCurrentUser();
  const { isUserSettingsInitialized } = useAuth();
  const { memoFilter: contextFilter } = useSpaceContext();
  const [params, setParams] = useSearchParams();
  const [writing, setWriting] = useState(false);
  const saved = Boolean(user && params.get("bookmarks") === "1");
  const filter = useMemoFilters({ includeMemoViews: true, includePinned: true, topLevelOnly: true });
  const { listSort, orderBy } = useMemoSorting({ pinnedFirst: false, state: State.NORMAL });
  const select = (bookmarks: boolean) => {
    const next = new URLSearchParams(params);
    if (bookmarks) next.set("bookmarks", "1");
    else next.delete("bookmarks");
    setParams(next);
    setWriting(false);
  };

  const header = (
    <div className="mb-3" aria-label={t("common.explore")} role="group">
      <section className="mb-3 overflow-hidden rounded-mu-lg bg-mu-surface shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        <div className="relative h-28 w-full overflow-hidden bg-[linear-gradient(120deg,#7d9784_0%,#5c7c68_50%,#3e5648_100%)] sm:h-32">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_85%_20%,rgba(255,255,255,0.22),transparent_45%)]" />
          <div className="relative flex h-full flex-col justify-end px-4 pb-3 sm:px-5">
            <h1 className="mu-heading text-white">{t("common.explore")}</h1>
            <p className="mu-caption text-white/80">{t("feed.explore-subtitle")}</p>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-1">
        {user ? (
          <>
            <Button variant={saved ? "ghost" : "neutral"} icon={<Rows3Icon />} aria-pressed={!saved} onClick={() => select(false)}>
              {t("common.all")}
            </Button>
            <Button variant={saved ? "neutral" : "ghost"} icon={<BookmarkIcon />} aria-pressed={saved} onClick={() => select(true)}>
              {t("feed.bookmarks")}
            </Button>
            {!saved && isUserSettingsInitialized && !writing && (
              <Button
                className="ms-auto"
                variant="primary"
                icon={<PenLineIcon />}
                onPointerEnter={preloadMemoEditing}
                onFocus={preloadMemoEditing}
                onClick={() => setWriting(true)}
              >
                {t("editor.new-memo")}
              </Button>
            )}
          </>
        ) : (
          <h1 className="mu-title">{t("common.explore")}</h1>
        )}
      </div>
    </div>
  );
  if (saved) return <BookmarkCollection key={user?.name} header={header} />;

  return (
    <NewMemoProvider>
      <PagedMemoList
        singleColumn
        showCreator
        showPending={Boolean(user)}
        contextFilter={contextFilter}
        filter={filter}
        orderBy={orderBy}
        listSort={listSort}
        emptyState={<EmptyLine message={t("memo.no-memos-yet")} />}
        renderHeader={() => header}
        renderLeading={() =>
          writing && user && isUserSettingsInitialized ? (
            <MemoEditor
              draft={{ scope: "explore" }}
              autoFocus
              placeholder={t("editor.any-thoughts")}
              className="mb-3"
              onCancel={() => setWriting(false)}
              onConfirm={() => setWriting(false)}
            />
          ) : null
        }
        renderer={(memo, { compact }) => (
          <MemoView
            key={getMemoKey(memo)}
            memo={memo}
            showCreator
            showVisibility
            showSpace
            compact={compact}
            feedFooter={<ExploreThread />}
          />
        )}
      />
    </NewMemoProvider>
  );
}
