import { Button } from "@usememos/ui";
import { BookmarkIcon, ImageIcon, Rows3Icon, XIcon } from "lucide-react";
import { type ChangeEvent, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import BookmarkCollection from "@/components/BookmarkCollection";
import { MemoEditor } from "@/components/MemoEditor";
import { deriveDefaultCreateTimeFromFilters } from "@/components/MemoEditor/edit/utils/deriveDefaultCreateTime";
import MemoView from "@/components/MemoView";
import ExploreThread from "@/components/MemoView/ExploreThread";
import PagedMemoList, { EmptyLine, getMemoKey } from "@/components/PagedMemoList";
import { useWelcomeGuide, WelcomeGuideDialog } from "@/components/WelcomeGuide";
import UserAvatar from "@/components/UserAvatar";
import { useAuth } from "@/contexts/AuthContext";
import { useGlobalMemoEditor } from "@/contexts/GlobalMemoEditorContext";
import { useMemoFilterContext } from "@/contexts/MemoFilterContext";
import { NewMemoProvider } from "@/contexts/NewMemoContext";
import { useSpaceContext } from "@/contexts/SpaceContext";
import { useMemoFilters, useMemoSorting } from "@/hooks";
import useCurrentUser from "@/hooks/useCurrentUser";
import { useMemoSuggestions } from "@/hooks/useMemoSuggestions";
import { useUpdateUserGeneralSetting } from "@/hooks/useUserQueries";
import { showErrorToast } from "@/lib/toast";
import { State } from "@/types/proto/api/common_pb";
import { Memo } from "@/types/proto/api/memo_service_pb";
import { useTranslate } from "@/utils/i18n";

const MAX_COVER_WIDTH = 1600;

/** Turns a picked cover image into a bounded JPEG data URL for the profile header. */
function coverDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/") || file.size > 12 * 1024 * 1024) {
      reject(new Error("unsupported cover image"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("cover read failed"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("cover decode failed"));
      image.onload = () => {
        const scale = Math.min(1, MAX_COVER_WIDTH / image.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("cover canvas unavailable"));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

const Home = () => {
  const user = useCurrentUser();
  const suggestions = useMemoSuggestions();
  const t = useTranslate();
  const { isUserSettingsInitialized, userGeneralSetting, refetchSettings } = useAuth();
  const { mutate: updateUserGeneralSetting, isPending: isUpdatingCover } = useUpdateUserGeneralSetting(user?.name);
  const { claimHomeAutoFocus } = useGlobalMemoEditor();
  const { filters } = useMemoFilterContext();
  const { memoFilter: contextFilter, selectedSpaceName, creatorUsername } = useSpaceContext();
  const [params, setParams] = useSearchParams();
  const personalTimeline = Boolean(creatorUsername && !selectedSpaceName);
  const ownTimeline = Boolean(personalTimeline && user && creatorUsername === user.username);
  const saved = ownTimeline && params.get("bookmarks") === "1";
  const selectBookmarks = (show: boolean) => {
    const next = new URLSearchParams(params);
    if (show) next.set("bookmarks", "1");
    else next.delete("bookmarks");
    setParams(next);
  };
  const defaultCreateTime = useMemo(() => deriveDefaultCreateTimeFromFilters(filters), [filters]);

  const memoFilter = useMemoFilters({
    includeMemoViews: true,
    includePinned: true,
    topLevelOnly: personalTimeline,
  });
  const canComposeInScope = Boolean(user && (!creatorUsername || creatorUsername === user.username));
  // The welcome guide belongs to the account's own timeline, not to Explore, a space or
  // another member's page.
  const onOwnHome = Boolean(user && creatorUsername === user.username);
  const welcomeGuide = useWelcomeGuide(onOwnHome);
  const rootRef = useRef<HTMLDivElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const coverUrl = userGeneralSetting?.coverUrl ?? "";

  const saveCover = (next: string) => {
    updateUserGeneralSetting(
      { generalSetting: { coverUrl: next }, updateMask: ["cover_url"] },
      {
        onSuccess: async () => {
          await refetchSettings();
        },
        onError: () => showErrorToast(`Memos · ${t("common.error-occurred")}`),
      },
    );
  };

  const handleCoverChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      saveCover(await coverDataUrl(file));
    } catch {
      showErrorToast(`Memos · ${t("common.error-occurred")}`);
    }
  };
  // Where the guide's last button puts the caret. The guide only opens on its own while the
  // timeline is empty, so the first editable surface on the page is the composer.
  const findComposer = () => rootRef.current?.querySelector<HTMLElement>("[contenteditable='true'], textarea") ?? null;
  // Pinning is the owner's arrangement of their own memos, so it only shapes a single
  // creator's feed; a mixed-author feed like Explore or a Space stays purely chronological.
  const honorPinned = Boolean(creatorUsername);

  const { listSort, orderBy } = useMemoSorting({
    pinnedFirst: honorPinned,
    state: State.NORMAL,
  });

  const header = ownTimeline ? (
    <div className="mb-3">
      {user && (
        <section
          aria-label={t("setting.preference.theme-moments")}
          className="mb-3 overflow-hidden rounded-mu-lg bg-mu-surface shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
        >
          <div className="relative h-36 w-full overflow-hidden bg-[linear-gradient(135deg,#a8b5a4_0%,#7d9480_48%,#4d6357_100%)] sm:h-44">
            {coverUrl && <img alt="" src={coverUrl} className="absolute inset-0 h-full w-full object-cover" />}
            <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/25 to-transparent" />
            <div className="absolute top-2 right-2 flex items-center gap-1.5">
              <input ref={coverInputRef} type="file" accept="image/*" hidden onChange={handleCoverChange} />
              <button
                type="button"
                disabled={isUpdatingCover}
                onClick={() => coverInputRef.current?.click()}
                className="mu-focus flex h-7 items-center gap-1 rounded-full border border-transparent bg-black/35 px-2.5 text-white backdrop-blur-sm transition-colors hover:bg-black/50 disabled:opacity-50"
              >
                <ImageIcon className="mu-icon-sm" />
                <span className="mu-caption">{t("common.edit")}</span>
              </button>
              {coverUrl && (
                <button
                  type="button"
                  disabled={isUpdatingCover}
                  aria-label={t("common.clear")}
                  onClick={() => saveCover("")}
                  className="mu-focus flex size-7 items-center justify-center rounded-full border border-transparent bg-black/35 text-white backdrop-blur-sm transition-colors hover:bg-black/50 disabled:opacity-50"
                >
                  <XIcon className="mu-icon-sm" />
                </button>
              )}
            </div>
          </div>
          <div className="relative flex items-end gap-3 px-4 pb-4">
            <span className="-mt-9 block shrink-0 rounded-mu-md border-[3px] border-mu-surface bg-mu-surface shadow-sm">
              <UserAvatar
                className="size-[68px] rounded-mu-md"
                avatarUrl={user.avatarUrl || undefined}
                name={user.displayName || user.username}
              />
            </span>
            <div className="min-w-0 flex-1 pb-0.5">
              <div className="mu-heading truncate text-mu-text">{user.displayName || user.username}</div>
              <div className="mu-caption truncate text-mu-text-secondary">@{user.username}</div>
              {user.description && <p className="mt-1 line-clamp-2 break-words mu-body text-mu-text-secondary">{user.description}</p>}
            </div>
          </div>
        </section>
      )}
      <div className="flex flex-wrap gap-1">
        <Button variant={saved ? "ghost" : "neutral"} icon={<Rows3Icon />} aria-pressed={!saved} onClick={() => selectBookmarks(false)}>
          {t("common.all")}
        </Button>
        <Button variant={saved ? "neutral" : "ghost"} icon={<BookmarkIcon />} aria-pressed={saved} onClick={() => selectBookmarks(true)}>
          {t("feed.bookmarks")}
        </Button>
      </div>
    </div>
  ) : undefined;
  if (saved) return <BookmarkCollection key={user?.name} header={header} />;

  return (
    <div ref={rootRef} className="w-full min-h-full bg-mu-canvas text-mu-text">
      <WelcomeGuideDialog
        open={welcomeGuide.open}
        onOpenChange={welcomeGuide.onOpenChange}
        composer={canComposeInScope ? findComposer : undefined}
      />
      <NewMemoProvider>
        <PagedMemoList
          singleColumn={personalTimeline}
          renderHeader={header ? () => header : undefined}
          renderer={(memo: Memo, { compact }) => (
            <MemoView
              key={getMemoKey(memo)}
              memo={memo}
              showCreator={!creatorUsername || personalTimeline}
              showVisibility
              showPinned={honorPinned}
              showSpace={!selectedSpaceName}
              compact={compact}
              feedFooter={personalTimeline ? <ExploreThread /> : undefined}
            />
          )}
          listSort={listSort}
          orderBy={orderBy}
          filter={memoFilter}
          contextFilter={contextFilter}
          showPending={canComposeInScope}
          pendingSpace={selectedSpaceName}
          emptyState={
            <EmptyLine
              message={t("memo.no-memos-yet")}
              action={onOwnHome ? t("welcome.reopen") : undefined}
              onAction={onOwnHome ? welcomeGuide.show : undefined}
            />
          }
          renderLeading={({ useGrid }) => {
            if (!isUserSettingsInitialized || !canComposeInScope) return null;

            return (
              <MemoEditor
                // Each Space keeps its own timeline draft; the editor restarts when the Space changes.
                draft={{ scope: "home", space: selectedSpaceName, createTime: defaultCreateTime }}
                autoFocus={claimHomeAutoFocus}
                className={useGrid ? undefined : "mb-2"}
                placeholder={t("editor.any-thoughts")}
                suggestions={suggestions}
              />
            );
          }}
        />
      </NewMemoProvider>
    </div>
  );
};

export default Home;
