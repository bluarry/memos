import { Button, Field, Input, Spinner } from "@usememos/ui";
import { useState } from "react";
import { useFieldErrors } from "@/hooks/useFieldErrors";
import { useFnOSConfiguration } from "@/hooks/useFnOSPhotos";
import { showErrorToast } from "@/lib/toast";
import { useTranslate } from "@/utils/i18n";
import SettingGroup from "./SettingGroup";

export default function FnOSSection() {
  const t = useTranslate();
  const { config, save } = useFnOSConfiguration();
  const fieldErrors = useFieldErrors<"url">();
  const [draft, setDraft] = useState<string>();
  if (!config.data && !config.isError) return null;

  const address = draft ?? config.data?.url ?? "";
  const gateway = config.data?.source === "gateway";
  const gatewayHTTPS = gateway && config.data?.mode === "https";
  const native = config.data?.source === "photos" || gateway;
  return (
    <SettingGroup title={gateway ? `${t("setting.storage.current-storage")} · fnOS NAS` : "fnOS NAS"} showSeparator>
      {config.isError ? (
        <Button variant="neutral" onClick={() => config.refetch()}>
          {t("common.retry")}
        </Button>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(address, {
              onSuccess: (result) => {
                if ("invalid" in result) fieldErrors.set("url", result.invalid);
                else setDraft(undefined);
              },
              onError: () => showErrorToast(`fnOS · ${t("common.error-occurred")}`),
            });
          }}
        >
          <Field.Root invalid={Boolean(fieldErrors.errors.url)} disabled={save.isPending}>
            <Field.Label>{gateway ? (gatewayHTTPS ? "fnOS HTTPS URL" : "fnOS Gateway URL") : native ? "fnOS HTTPS URL" : "WebDAV URL"}</Field.Label>
            <Input
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                gateway
                  ? gatewayHTTPS
                    ? "https://gateway.lab.example.test:18543/"
                    : "http://192.168.1.20:18543/"
                  : native
                    ? "https://nas.example.test:5667/"
                    : "https://nas.example.test:5006/Photos/Memos/"
              }
              value={address}
              onChange={(event) => {
                setDraft(event.target.value);
                fieldErrors.clear("url");
              }}
            />
            {fieldErrors.errors.url && <Field.Error match>{fieldErrors.errors.url}</Field.Error>}
          </Field.Root>
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              disabled={save.isPending || address.trim() === config.data?.url}
              icon={save.isPending ? <Spinner label={t("editor.blocks.loading")} /> : undefined}
            >
              {t("common.save")}
            </Button>
          </div>
        </form>
      )}
    </SettingGroup>
  );
}
