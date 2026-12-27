import { create } from "@bufbuild/protobuf";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import StorageSection from "@/components/Settings/StorageSection";
import {
  InstanceSetting_StorageSchema,
  InstanceSetting_StorageSettingSchema,
  InstanceSetting_StorageType,
} from "@/types/proto/api/instance_service_pb";

const config = vi.hoisted(() => vi.fn());
const saveAddress = vi.hoisted(() => vi.fn());
const saveSetting = vi.hoisted(() => vi.fn());

const storageSetting = create(InstanceSetting_StorageSettingSchema, {
  defaultStorageId: "local",
  filepathTemplate: "assets/{timestamp}_{uuid}_{filename}",
  storages: [create(InstanceSetting_StorageSchema, { id: "local", type: InstanceSetting_StorageType.LOCAL })],
});

vi.mock("@/contexts/InstanceContext", () => ({ useInstance: () => ({ storageSetting }) }));
vi.mock("@/hooks/useConfigurationQueries", () => ({ useManagedResource: () => undefined, isFieldManaged: () => false }));
vi.mock("@/hooks/useFnOSPhotos", () => ({
  useFnOSConfiguration: () => ({ config: { data: config() }, save: { mutateAsync: saveAddress } }),
}));
vi.mock("@/hooks/useFnOSGateway", () => ({
  useFnOSBinding: () => ({ bind: {}, unbind: {} }),
  useFnOSCapabilities: () => ({}),
}));
vi.mock("@/components/Settings/useInstanceSettingUpdater", () => ({
  default: () => saveSetting,
  buildInstanceSettingName: () => "instance/settings/STORAGE",
}));
vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  useTranslate: () => (key: string) => key,
}));

test("shows the deployment requirement and blocks saving fnOS storage before the gateway is enabled", () => {
  config.mockReturnValue({ url: "" });
  render(<StorageSection />);

  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: /setting.storage.type-fnos/ }));

  expect(screen.getByRole("alert")).toHaveTextContent("setting.storage.fnos-http-key-required");
  expect(screen.queryByRole("textbox", { name: "setting.storage.fnos-address" })).toBeNull();
  expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
  expect(saveAddress).not.toHaveBeenCalled();
  expect(saveSetting).not.toHaveBeenCalled();
});

test("lets the administrator save the address and storage choice when the gateway is enabled", async () => {
  const url = "http://192.168.5.200:18543/";
  config.mockReturnValue({ source: "gateway", mode: "http", url: "" });
  saveAddress.mockResolvedValue({ config: { source: "gateway", mode: "http", url } });
  render(<StorageSection />);

  fireEvent.click(screen.getByRole("radio", { name: /setting.storage.type-fnos/ }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "setting.storage.fnos-gateway-url" }), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));

  await waitFor(() => expect(saveSetting).toHaveBeenCalledOnce());
  expect(saveAddress).toHaveBeenCalledWith(url);
});
