import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRequestToken } from "@/connect";
import { reachabilityFetch } from "@/lib/offline/reachability";
import { User_Role } from "@/types/proto/api/user_service_pb";
import useCurrentUser from "./useCurrentUser";

interface PhotoEntry {
  name: string;
  directory: boolean;
}

async function fnosFetch(path: string, init?: RequestInit) {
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
      if (!response.ok) throw new Error("Unable to load the fnOS WebDAV address");
      return response.json();
    },
  });
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (url: string): Promise<{ config: FnOSConfiguration } | { invalid: string }> => {
      const response = await fnosFetch("config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (response.status === 400) return { invalid: (await response.json()).message };
      if (!response.ok) throw new Error("Unable to save the fnOS WebDAV address");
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
        return response.ok && response.headers.get("Content-Type")?.startsWith("application/json") && (await response.json()) === true;
      },
    }).data === true
  );
}

export function useFnOSDirectory(path: string) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "directory", path],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<PhotoEntry[]> => {
      const response = await fnosFetch(`entries?${new URLSearchParams({ path })}`, { signal });
      if (!response.ok) throw new Error("Unable to list fnOS photos");
      return response.json();
    },
  });
}

export function useFnOSImage(path: string, name: string) {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ["fnos", user?.name, "image", path],
    enabled: name !== "",
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fnosFetch(`image?${new URLSearchParams({ path })}`, { signal });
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
