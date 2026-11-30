import { ApiError } from "../errors.js";

export const plainReason = (code: string | undefined): string => {
  switch (code) {
    case "EACCES":
      return "Permission denied";
    case "EROFS":
      return "Read-only file system";
    case "ELOOP":
      return "Too many links";
    case "ENOTDIR":
      return "Not a folder";
    case "EISDIR":
      return "Is a folder";
    default:
      return "The file system refused it";
  }
};

/** A file system failure as the API's answer: nothing there is a 404, anything else a 422 with a plain reason. */
export function fsError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return new ApiError(404, "path_not_found", "Nothing at this path.");
  return new ApiError(422, "fs_error", plainReason(code));
}
