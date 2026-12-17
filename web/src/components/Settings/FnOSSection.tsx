import { Button, Field, Input } from "@usememos/ui";
import { useState } from "react";
import { fnosErrorKey, useFnOSBinding, useFnOSCapabilities } from "@/hooks/useFnOSGateway";
import { useFnOSConfiguration } from "@/hooks/useFnOSPhotos";
import { showErrorToast } from "@/lib/toast";
import { useTranslate } from "@/utils/i18n";
import SettingGroup from "./SettingGroup";
import { SettingList, SettingListItem } from "./SettingList";

export interface FnOSSectionProps {
  /** Draft gateway address, owned by the storage page's single Save. */
  address: string;
  onAddressChange: (value: string) => void;
  /** Validation message for the address field. */
  urlError?: string;
  /** Enter in the address field asks the page to run its single Save. */
  onSave?: () => void;
  /** True while the page-level Save is in flight. */
  saving?: boolean;
}

/**
 * fnOS panel inside the storage page. The gateway address is edited here and
 * saved together with the storage choice by the page's one Save button; linking
 * and unlinking the signed-in user's fnOS account stay direct actions here.
 */
export default function FnOSSection({ address, onAddressChange, urlError, onSave, saving }: FnOSSectionProps) {
  const t = useTranslate();
  const { config } = useFnOSConfiguration();
  const gateway = config.data?.source === "gateway";
  const capabilities = useFnOSCapabilities(gateway);
  const { bind, unbind } = useFnOSBinding();
  const [code, setCode] = useState("");

  if (config.isError) {
    return (
      <SettingGroup title={t("fnos.title")} showSeparator>
        <Button variant="neutral" onClick={() => config.refetch()}>
          {t("common.retry")}
        </Button>
      </SettingGroup>
    );
  }
  if (!config.data) return null;

  const gatewayHTTPS = gateway && config.data?.mode === "https";
  const bound = capabilities.data?.bound ?? false;
  const busy = Boolean(saving) || bind.isPending || unbind.isPending;
  const fail = (error: unknown, context: "bind" | "request" = "request") =>
    showErrorToast(`fnOS · ${t(fnosErrorKey(error, context))}`);
  const source =
    capabilities.data?.albumsSource === "index"
      ? t("fnos.source-index")
      : capabilities.data?.albumsSource === "delegated"
        ? t("fnos.source-delegated")
        : t("fnos.unavailable");

  return (
    <SettingGroup title={t("fnos.title")} showSeparator>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave?.();
        }}
      >
        <Field.Root invalid={Boolean(urlError)} disabled={busy}>
          <Field.Label>{gatewayHTTPS ? t("setting.storage.fnos-https-url") : gateway ? t("setting.storage.fnos-gateway-url") : t("setting.storage.fnos-address")}</Field.Label>
          <Input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder={gatewayHTTPS ? "https://gateway.lab.example.test:18543/" : "http://192.168.1.20:18543/"}
            value={address}
            onChange={(event) => onAddressChange(event.target.value)}
          />
          {urlError ? (
            <Field.Error match>{urlError}</Field.Error>
          ) : (
            <Field.Description>{t("setting.storage.fnos-address-description")}</Field.Description>
          )}
        </Field.Root>
      </form>

      {gateway && capabilities.isError && (
        <div role="alert" className="flex items-center gap-2">
          <span className="mu-body">{t(fnosErrorKey(capabilities.error))}</span>
          <Button variant="neutral" onClick={() => capabilities.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      {gateway && (
        <SettingList>
          <SettingListItem label={t("fnos.account")} description={bound ? t("fnos.account-linked") : t("fnos.account-unlinked")}>
            {bound ? (
              <Button variant="neutral" disabled={busy} onClick={() => unbind.mutate(undefined, { onError: (error) => fail(error) })}>
                {t("common.unlink")}
              </Button>
            ) : (
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  bind.mutate(code.trim(), {
                    onSuccess: () => setCode(""),
                    onError: (error) => fail(error, "bind"),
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
