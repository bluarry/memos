import { Button, Field, Input, Spinner } from "@usememos/ui";
import { useState } from "react";
import { useFieldErrors } from "@/hooks/useFieldErrors";
import { useFnOSBinding, useFnOSCapabilities } from "@/hooks/useFnOSGateway";
import { useFnOSConfiguration } from "@/hooks/useFnOSPhotos";
import { showErrorToast } from "@/lib/toast";
import { useTranslate } from "@/utils/i18n";
import SettingGroup from "./SettingGroup";
import { SettingList, SettingListItem } from "./SettingList";

/**
 * One-stop fnOS panel: the administrator saves the gateway address here, and
 * every signed-in user links or unlinks their own fnOS account here as well.
 * The editor picker never asks for a pairing code any more.
 */
export default function FnOSSection() {
  const t = useTranslate();
  const { config, save } = useFnOSConfiguration();
  const gateway = config.data?.source === "gateway";
  const capabilities = useFnOSCapabilities(gateway);
  const { bind, unbind } = useFnOSBinding();
  const fieldErrors = useFieldErrors<"url">();
  const [draft, setDraft] = useState<string>();
  const [pathDraft, setPathDraft] = useState<string>();
  const [code, setCode] = useState("");

  if (config.isError) {
    return (
      <SettingGroup title="fnOS NAS" showSeparator>
        <Button variant="neutral" onClick={() => config.refetch()}>
          {t("common.retry")}
        </Button>
      </SettingGroup>
    );
  }
  if (!config.data) return null;

  const address = draft ?? config.data?.url ?? "";
  const uploadPath = pathDraft ?? config.data?.uploadPath ?? "";
  const gatewayHTTPS = gateway && config.data?.mode === "https";
  const bound = capabilities.data?.bound ?? false;
  const busy = save.isPending || bind.isPending || unbind.isPending;
  const fail = () => showErrorToast(`fnOS · ${t("common.error-occurred")}`);
  const source =
    capabilities.data?.albumsSource === "index"
      ? t("fnos.source-index")
      : capabilities.data?.albumsSource === "delegated"
        ? t("fnos.source-delegated")
        : t("fnos.unavailable");

  return (
    <SettingGroup title="fnOS NAS" showSeparator>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ url: address, uploadPath }, {
            onSuccess: (result) => {
              if ("invalid" in result) fieldErrors.set("url", result.invalid);
              else {
                setDraft(undefined);
                setPathDraft(undefined);
              }
            },
            onError: fail,
          });
        }}
      >
        <Field.Root invalid={Boolean(fieldErrors.errors.url)} disabled={save.isPending}>
          <Field.Label>{gatewayHTTPS ? "fnOS HTTPS URL" : gateway ? "fnOS Gateway URL" : t("setting.storage.fnos-address")}</Field.Label>
          <Input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder={gatewayHTTPS ? "https://gateway.lab.example.test:18543/" : "http://192.168.1.20:18543/"}
            value={address}
            onChange={(event) => {
              setDraft(event.target.value);
              fieldErrors.clear("url");
            }}
          />
          {fieldErrors.errors.url ? (
            <Field.Error match>{fieldErrors.errors.url}</Field.Error>
          ) : (
            <Field.Description>{t("setting.storage.fnos-address-description")}</Field.Description>
          )}
        </Field.Root>
        <Field.Root disabled={save.isPending}>
          <Field.Label>{t("setting.storage.fnos-upload-path")}</Field.Label>
          <Input
            autoComplete="off"
            spellCheck={false}
            placeholder="memos/2026"
            value={uploadPath}
            onChange={(event) => setPathDraft(event.target.value)}
          />
          <Field.Description>{t("setting.storage.fnos-upload-path-description")}</Field.Description>
        </Field.Root>
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            disabled={save.isPending || (address.trim() === (config.data?.url ?? "") && uploadPath.trim() === (config.data?.uploadPath ?? ""))}
            icon={save.isPending ? <Spinner label={t("editor.blocks.loading")} /> : undefined}
          >
            {t("common.save")}
          </Button>
        </div>
      </form>

      {gateway && (
        <SettingList>
          <SettingListItem label={t("fnos.account")} description={bound ? t("fnos.account-linked") : t("fnos.account-unlinked")}>
            {bound ? (
              <Button variant="neutral" disabled={busy} onClick={() => unbind.mutate(undefined, { onError: fail })}>
                {t("common.unlink")}
              </Button>
            ) : (
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  bind.mutate(code.trim(), {
                    onSuccess: () => setCode(""),
                    onError: fail,
                  });
                }}
              >
                <Input
                  autoComplete="off"
                  maxLength={16}
                  placeholder={t("fnos.pair")}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
                <Button type="submit" variant="primary" disabled={busy || code.trim().length !== 16}>
                  {t("fnos.bind")}
                </Button>
              </form>
            )}
          </SettingListItem>
          {bound && (
            <SettingListItem label={t("fnos.writable")} description={t("fnos.writable-description")}>
              <span className="mu-body">{capabilities.data?.writable ? t("fnos.writable-ready") : t("fnos.writable-missing")}</span>
            </SettingListItem>
          )}
          <SettingListItem label={t("fnos.album-source")} description={t("fnos.album-source-description")}>
            <span className="mu-body">{capabilities.isLoading ? t("editor.blocks.loading") : source}</span>
          </SettingListItem>
        </SettingList>
      )}
    </SettingGroup>
  );
}
