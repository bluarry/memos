import { Button } from "@usememos/ui";
import { BookmarkIcon, PenLineIcon, Rows3Icon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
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

  return (
    <NewMemoProvider>
      <PagedMemoList
        singleColumn
        showCreator
        bookmarkedOnly={saved}
        showPending={Boolean(user) && !saved}
        contextFilter={contextFilter}
        filter={filter}
        orderBy={orderBy}
        listSort={listSort}
        emptyState={<EmptyLine message={t(saved ? "feed.empty" : "memo.no-memos-yet")} />}
        renderHeader={() => (
          <div className="mb-3 flex flex-wrap items-center gap-1" aria-label={t("common.explore")} role="group">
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
        )}
        renderLeading={() =>
          writing && !saved && user && isUserSettingsInitialized ? (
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
