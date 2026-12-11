export const MAX_UPLOAD_MIB = 50;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MIB * 1024 * 1024;
export const MAX_RAW_UPLOAD_BYTES = 250 * 1024 * 1024;
// Leave room for multipart fields, then keep proxy buffering above the action limit.
export const MAX_ACTION_BODY_BYTES = MAX_UPLOAD_BYTES + 1024 * 1024;
export const MAX_PROXY_BODY_BYTES = MAX_ACTION_BODY_BYTES + 1024 * 1024;
export const MIN_PREVIEW_SHORT_EDGE = 180;
export const MIN_PREVIEW_LONG_EDGE = 360;
