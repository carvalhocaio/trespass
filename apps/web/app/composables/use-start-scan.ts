import { toast } from "vue-sonner";
import { readApiErrorMessage } from "../lib/api-error";

/**
 * Starts a scan and navigates to its results page. Shared by the dashboard
 * (new scan) and the scan page (re-scan) — both POST the same shape and must
 * surface the same failure feedback, which used to be duplicated (and, on
 * the re-scan path, silently dropped).
 */
export function useStartScan() {
  const { apiFetch } = useApi();

  async function startScan(repoId: string, withLlm: boolean): Promise<boolean> {
    try {
      const res = await apiFetch<{ scan: { id: string } }>("/api/scans", {
        method: "POST",
        body: { repoId, includeLlm: withLlm },
      });
      await navigateTo(`/scans/${res.scan.id}`);
      return true;
    } catch (err) {
      toast.error(readApiErrorMessage(err, "Failed to start scan"));
      return false;
    }
  }

  return { startScan };
}
