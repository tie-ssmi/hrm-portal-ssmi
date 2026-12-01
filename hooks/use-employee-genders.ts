import { useQueries } from "@tanstack/react-query"
import { fetchEmployeeGender } from "@/services/employees"

// uid → gender for people whose record doesn't carry it. Cached per uid for
// the session, so the same person is read once across every list.
export function useEmployeeGenders(uids: ReadonlyArray<string | null | undefined>): Record<string, string | undefined> {
  const unique = Array.from(new Set(uids.filter((u): u is string => !!u)))
  const results = useQueries({
    queries: unique.map((uid) => ({
      queryKey: ["employeeGender", uid],
      queryFn: () => fetchEmployeeGender(uid),
      staleTime: Infinity,
      gcTime: 60 * 60 * 1000,
    })),
  })
  const map: Record<string, string | undefined> = {}
  unique.forEach((uid, i) => {
    map[uid] = results[i]?.data ?? undefined
  })
  return map
}
