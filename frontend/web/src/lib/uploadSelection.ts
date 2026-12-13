export interface UploadSelectionState {
  files: File[];
  syntheticOnlyAcknowledged: boolean;
}

export type UploadSelectionAction =
  | { type: "add-files"; files: File[] }
  | { type: "remove-file"; index: number }
  | { type: "acknowledge-synthetic-only"; acknowledged: boolean }
  | { type: "reset" };

export function uploadSelectionReducer(
  state: UploadSelectionState,
  action: UploadSelectionAction,
): UploadSelectionState {
  switch (action.type) {
    case "add-files":
      return action.files.length
        ? { files: state.files.concat(action.files), syntheticOnlyAcknowledged: false }
        : state;
    case "remove-file":
      return action.index >= 0 && action.index < state.files.length
        ? {
            files: state.files.filter((_, index) => index !== action.index),
            syntheticOnlyAcknowledged: false,
          }
        : state;
    case "acknowledge-synthetic-only":
      return { ...state, syntheticOnlyAcknowledged: action.acknowledged };
    case "reset":
      return { files: [], syntheticOnlyAcknowledged: false };
  }
}

export function canProcessUpload(
  files: readonly File[],
  busy: boolean,
  demoMode: boolean,
  syntheticOnlyAcknowledged: boolean,
): boolean {
  return files.length > 0 && !busy && (!demoMode || syntheticOnlyAcknowledged);
}
