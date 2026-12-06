import type {
  GoogleAccountConfigureClientInput,
  GoogleAccountDisconnectInput,
  GoogleAccountError,
  GoogleAccountSetLabelInput,
  GoogleAccountSetProjectAccessInput,
  GoogleAccountStartSignInInput,
  GoogleAccountStatus,
  GoogleService,
  PersonalDataSource,
  ProjectId,
} from "@specweave-studio/contracts";
import type * as Effect from "effect/Effect";

import type * as GmailSendApproval from "./GmailSendApproval.ts";
import type { GoogleProjectStatus } from "./googleAccountHealth.ts";
import type { readGmailDraft } from "./googleAccountLogic.ts";

/** Which account a call uses: an address, label or id; "all" where a tool says so. */
export interface AccountChoice {
  readonly account?: string | undefined;
}
export interface GmailSearchInput extends AccountChoice {
  readonly query: string;
  readonly maxResults?: number | undefined;
}
export interface CalendarEventsInput extends AccountChoice {
  readonly timeMin?: string | undefined;
  readonly timeMax?: string | undefined;
  readonly query?: string | undefined;
  readonly maxResults?: number | undefined;
}
export interface GmailCreateDraftInput {
  /** The message being answered, by the id studio_google_gmail_search returned. */
  readonly messageId: string;
  readonly body: string;
}
/** A new message drafted inside SpecWithCode, sent only after the person clicks Send. */
export interface GmailComposeDraftInput extends AccountChoice {
  /** Plain addresses, comma separated. */
  readonly to: string;
  readonly cc?: string | undefined;
  readonly subject: string;
  readonly body: string;
}
export interface DriveSearchInput extends AccountChoice {
  readonly text?: string | undefined;
  readonly modifiedAfter?: string | undefined;
  readonly maxResults?: number | undefined;
}

export type GmailDraftView = NonNullable<ReturnType<typeof readGmailDraft>> & {
  /** The address the draft is sent from. */
  readonly from: string | null;
};

export interface GoogleAccountServiceShape {
  readonly status: Effect.Effect<GoogleAccountStatus>;
  readonly configureClient: (
    input: GoogleAccountConfigureClientInput,
  ) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  readonly startSignIn: (
    input: GoogleAccountStartSignInInput,
  ) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  /** Finishes sign-in from the address Google redirected to. */
  readonly completeSignIn: (input: {
    readonly callbackUrl: string;
  }) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  /** The loopback callback route: finishes sign-in and returns the page to show. */
  readonly callbackPage: (callbackUrl: string) => Effect.Effect<string>;
  /** A single-use path of the Google Picker page for one account. */
  readonly drivePicker: (input: {
    readonly account: string;
  }) => Effect.Effect<{ readonly path: string }, GoogleAccountError>;
  /** The Google Picker page for the query of a path drivePicker returned. */
  readonly drivePickerPage: (query: string) => Effect.Effect<string>;
  readonly setProjectAccess: (
    input: GoogleAccountSetProjectAccessInput,
  ) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  readonly setLabel: (
    input: GoogleAccountSetLabelInput,
  ) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  /**
   * Revokes and forgets one account's sign-in, or every account's. Keeps the OAuth
   * client and the project switches unless `forget` is set.
   */
  readonly disconnect: (
    input?: GoogleAccountDisconnectInput,
  ) => Effect.Effect<GoogleAccountStatus, GoogleAccountError>;
  /** Forgets everything, the OAuth client included. */
  readonly remove: Effect.Effect<GoogleAccountStatus, GoogleAccountError>;

  // Agent reads, each limited to what the project was given.
  readonly projectAccess: (
    projectId: ProjectId,
    input?: { readonly checkConnection?: boolean | undefined },
    allowedSources?: ReadonlyArray<PersonalDataSource> | undefined,
  ) => Effect.Effect<GoogleProjectStatus>;
  readonly gmailSearch: (
    projectId: ProjectId,
    input: GmailSearchInput,
  ) => Effect.Effect<unknown, GoogleAccountError>;
  readonly gmailRead: (
    projectId: ProjectId,
    messageId: string,
  ) => Effect.Effect<unknown, GoogleAccountError>;
  /**
   * Saves a reply draft in the mailbox the message came to, threaded under it.
   * It is never sent: the person reviews and sends it.
   */
  readonly gmailCreateDraft: (
    projectId: ProjectId,
    input: GmailCreateDraftInput,
  ) => Effect.Effect<
    {
      readonly draftId: string;
      readonly threadId: string | null;
      readonly from: string | null;
      readonly to: string;
      readonly subject: string;
      readonly link: string | null;
      readonly sent: false;
    },
    GoogleAccountError
  >;
  /** Drafts a new message inside SpecWithCode; nothing is saved in the mailbox or sent. */
  readonly gmailComposeDraft: (
    projectId: ProjectId,
    input: GmailComposeDraftInput,
  ) => Effect.Effect<
    {
      readonly draftId: string;
      readonly from: string | null;
      readonly to: string;
      readonly cc?: string;
      readonly subject: string;
      readonly keptIn: "SpecWithCode";
      readonly sent: false;
    },
    GoogleAccountError
  >;
  /** One saved draft, read so the person sees exactly what would be sent and from where. */
  readonly gmailDraft: (
    projectId: ProjectId,
    draftId: string,
  ) => Effect.Effect<GmailDraftView, GoogleAccountError>;
  readonly gmailPrepareSend: (
    projectId: ProjectId,
    chatId: string,
    draftId: string,
  ) => Effect.Effect<GmailSendApproval.GmailApprovalPreview, GoogleAccountError>;
  readonly gmailDiscardSendApproval?: (snapshotId: string) => Effect.Effect<void>;
  readonly gmailPurgeExpiredSendApprovals?: () => Effect.Effect<void>;
  /**
   * Sends an immutable approved copy, retaining the source draft. Only the reply card's Send answer may lead here: the
   * caller checks that answer before calling, and nothing else in Studio sends mail.
   */
  readonly gmailSendDraft: (
    projectId: ProjectId,
    draftId: string,
    chatId: string,
    snapshotId: string,
  ) => Effect.Effect<
    {
      readonly sent: true;
      readonly sourceDraftRetained: true;
      readonly from: string | null;
      readonly messageId: string | null;
      readonly threadId: string | null;
    },
    GoogleAccountError
  >;
  readonly calendarEvents: (
    projectId: ProjectId,
    input: CalendarEventsInput,
  ) => Effect.Effect<unknown, GoogleAccountError>;
  /**
   * What the briefing setup needs, across every connected account: an address when
   * any is connected, each project's readable services and where it was set up.
   */
  readonly briefingState: Effect.Effect<{
    readonly email: string | null;
    readonly projects: ReadonlyArray<{
      readonly projectId: string;
      readonly services: ReadonlyArray<GoogleService>;
    }>;
    readonly services: ReadonlyArray<GoogleService>;
    readonly briefingSetUp: ReadonlyArray<string>;
  }>;
  /** Records that the briefing was set up for this project with the connected accounts. */
  readonly markBriefingSetUp: (projectId: ProjectId) => Effect.Effect<void, GoogleAccountError>;
  readonly driveSearch: (
    projectId: ProjectId,
    input: DriveSearchInput,
  ) => Effect.Effect<unknown, GoogleAccountError>;
  readonly driveRead: (
    projectId: ProjectId,
    fileId: string,
  ) => Effect.Effect<unknown, GoogleAccountError>;
}
