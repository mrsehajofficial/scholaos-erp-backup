export const ACTIVE_SCHOOL_STORAGE_KEY = "scholaos_active_school_id";
export const SCHOOL_CHANGE_EVENT = "scholaos-school-change";
export const SCHOOLS_LIST_CHANGED_EVENT = "scholaos-schools-changed";

export function getSelectedSchoolId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(ACTIVE_SCHOOL_STORAGE_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setSelectedSchoolId(schoolId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const clean = schoolId && schoolId.trim().length > 0 ? schoolId.trim() : null;
    if (clean) {
      window.localStorage.setItem(ACTIVE_SCHOOL_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY);
    }
    window.dispatchEvent(new CustomEvent<string | null>(SCHOOL_CHANGE_EVENT, { detail: clean }));
  } catch {
    /* ignore storage errors */
  }
}

export function clearSelectedSchoolId(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function notifySchoolsListChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SCHOOLS_LIST_CHANGED_EVENT));
}
