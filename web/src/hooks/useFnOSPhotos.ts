import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRequestToken } from "@/connect";
import { reachabilityFetch } from "@/lib/offline/reachability";
import { User_Role } from "@/types/proto/api/user_service_pb";
import useCurrentUser from "./useCurrentUser";

export interface FnOSPhotoEntry {
  name: string;
  directory: boolean;
  photoId?: string;
}

export async function fnosFetch(path: string, init?: RequestInit) {
  const token = await getRequestToken();
  if (!token) throw new Error("Missing Memos session");
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return reachabilityFetch(`/file/fnos/${path}`, {
    ...init,
    credentials: "omit",
    cache: "no-store",
    headers,
  });
}

interface FnOSConfiguration {
  url: string;
  /** Relative subdirectory used for new attachments; empty means the default folder. */
  uploadPath?: string;
  source?: "photos" | "gateway";
  mode?: "http" | "https";
}

const gatewayStorageKey = (user: string) => `fnos:gateway:${user}`;

export function isRememberedFnOSGateway(user?: string): boolean {
  if (!user) return false;
  try {
    return localStorage.getItem(gatewayStorageKey(user)) === "1";
  } catch {
    return false;
  }
}

function rememberFnOSGateway(user: string, active: boolean) {
  try {
    if (active) localStorage.setItem(gatewayStorageKey(user), "1");
    else localStorage.removeItem(gatewayStorageKey(user));
  } catch {
    /* Storage can be disabled. */
  }
}

export function useFnOSConfiguration() {
  const user = useCurrentUser();
  const client = useQueryClient();
  const queryKey = ["fnos", user?.name, "config"];
  const config = useQuery({
    queryKey,
    enabled: user?.role === User_Role.ADMIN,
    queryFn: async ({ signal }): Promise<FnOSConfiguration | null> => {
      const response = await fnosFetch("config", { signal });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Unable to load the fnOS address");
      return response.json();
    },
  });
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (input: { url: string; uploadPath?: string }): Promise<{ config: FnOSConfiguration } | { invalid: string }> => {
      const response = await fnosFetch("config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (response.status === 400) return { invalid: (await response.json()).message };
      if (!response.ok) throw new Error("Unable to save the fnOS address");
      return { config: await response.json() };
    },
    onSuccess: (result) => {
      if ("config" in result) {
        client.setQueryData(queryKey, result.config);
        void client.invalidateQueries({ queryKey: ["fnos"] });
      }
    },
  });
  return { config, save };
}

export function useFnOSAvailable() {
  const user = useCurrentUser();
  return (
    useQuery({
      queryKey: ["fnos", user?.name, "available"],
      enabled: Boolean(user?.name),
      staleTime: 60_000,
      queryFn: async ({ signal }) => {
        const response = await fnosFetch("status", { signal });
        if (response.status === 429 || response.status >= 500) throw new Error("Unable to check fnOS availability");
        if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/json")) {
          if (user?.name) rememberFnOSGateway(user.name, false);
          return false;
        }
        const source: unknown = await response.json();
        if (user?.name) rememberFnOSGateway(user.name, source === "gateway");
        return source === "gateway" || source === "photos" || source === "photos-upload" ? source : source === true;
      },
    }).data ?? false
  );
}

export function useFnOSDirectory(path: string, offset = 0) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "directory", path, offset],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<FnOSPhotoEntry[]> => {
      const response = await fnosFetch(`entries?${new URLSearchParams({ path, offset: String(offset) })}`, { signal });
      if (!response.ok) throw new Error("Unable to list fnOS photos");
      return response.json();
    },
  });
}

export function useFnOSSearch(q: string) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "search", q],
    enabled: q !== "",
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<FnOSPhotoEntry[]> => {
      const response = await fnosFetch(`search?${new URLSearchParams({ q })}`, { signal });
      if (!response.ok) throw new Error("Unable to search fnOS Photos");
      return response.json();
    },
  });
}

export function useFnOSImage(path: string, name: string, photoId?: string) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "image", path, photoId],
    enabled: name !== "",
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fnosFetch(`image?${new URLSearchParams(photoId ? { id: photoId } : { path })}`, { signal });
      if (!response.ok) throw new Error("Unable to read the fnOS image");
      const blob = await response.blob();
      return new File([blob], name, { type: blob.type });
    },
  });
}

export async function uploadFnOSImage({ file, path }: { file: File; path: string }) {
  const response = await fnosFetch(`image?${new URLSearchParams({ name: file.name, path })}`, { method: "PUT", body: file });
  if (response.status !== 204) throw new Error("Unable to upload the fnOS image");
  return file;
}
