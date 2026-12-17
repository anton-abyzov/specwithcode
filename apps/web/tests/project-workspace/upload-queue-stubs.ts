/* The rest of `lib/attachmentUploadQueue` the composer imports. The fixture keeps no
   uploads (`useAttachmentUploadStore` in mocks.tsx is always empty), so there is
   nothing to read, release, retry or verify. */
export const readAttachmentUpload = (_imageId: string) => undefined;
export const releaseAttachmentUpload = (_imageId: string) => {};
export const releasePersistedAttachmentUpload = (_input: unknown) => {};
export const retryAttachmentUpload = (_input: unknown) => {};
export const verifyStashedAttachmentUpload = async (_input: unknown) =>
  ({ status: "verified" }) as const;
export const releaseDraftAttachments = (_attachments: ReadonlyArray<unknown>) => {};
