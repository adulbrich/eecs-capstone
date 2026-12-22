import { redactQueryError } from "#/lib/_internal/redact-query-error";
import type { NotificationConfig } from "#/lib/email/config";
import { buildNotificationConfig } from "#/lib/email/config";
import {
  inventoryRequestSubmittedEmail,
  notificationEmail,
} from "#/lib/email/templates";
import type { InventoryNotice } from "#/lib/inventory-notifications";
import { EMAILED_INVENTORY_TYPES } from "#/lib/inventory-notifications";
import type { EmailOptions, SendEmailFn } from "./email-dispatch";
import { emailDispatch } from "./email-dispatch";

/**
 * Sends the email an inventory notice owes, if it owes one. Never throws, for
 * the reason `notifyTransitionByEmail` gives: this runs after the transaction
 * that wrote the bell row, and a failed email must not undo a checkout.
 *
 * The decision of who and what is the notice's own (`notificationFor` and
 * `customLineNotification`); this module only asks two questions of it: is
 * the type one that goes by email, and is there an address. A walk-in holder
 * answers yes to the second with no account at all, which is the case the
 * bell cannot serve and this exists for.
 *
 * The staff skip (#387) is honored here, once, rather than at the six call
 * sites: `sendEmail: false` drops the email and nothing else, since the bell
 * row was written inside the transaction that produced the notice. It is
 * distinct from `TransitionInput.silent`, which suppresses the notice itself
 * and so both channels. A self-service caller never reaches this with a
 * skip: `transitionItem` withholds it when an authority is set.
 */
export async function notifyInventoryByEmail(
  notice: InventoryNotice | null,
  opts?: EmailOptions,
  config: NotificationConfig = buildNotificationConfig()
): Promise<void> {
  if (!notice || opts?.sendEmail === false) {
    return;
  }
  const address = notice.recipient.email;
  if (!(address && EMAILED_INVENTORY_TYPES.has(notice.type))) {
    return;
  }
  try {
    if (!config.appBaseUrl) {
      throw new Error(
        "BETTER_AUTH_URL is not set, so no inventory email could be addressed"
      );
    }
    const dispatch = emailDispatch(opts?.send);
    await dispatch(
      address,
      notificationEmail({
        message: notice.emailMessage ?? notice.message,
        title: notice.title,
        url: `${config.appBaseUrl}${notice.link}`,
      })
    );
  } catch (error) {
    console.error(
      `Inventory email failed (${notice.type})`,
      redactQueryError(error)
    );
  }
}

export interface SubmittedRequest {
  id: string;
  /** What was asked for: item names, or custom line names. */
  lines: string[];
  requester: { email: string | null; name: string | null };
}

/**
 * Tells the staff inbox a request arrived. Never throws. The admin overview
 * tile stays as the in-app signal; nothing writes staff a bell row. Under the
 * console transport an unset inbox warns and drops it, the same as the
 * project submission notice; under `ses` the app refuses to boot without one.
 */
export async function notifyRequestSubmittedByEmail(
  request: SubmittedRequest,
  kind: "cart" | "custom",
  send?: SendEmailFn,
  config: NotificationConfig = buildNotificationConfig()
): Promise<void> {
  try {
    if (!config.staffInbox) {
      console.warn(
        `EMAIL_STAFF_INBOX is unset, so no ${kind} request notice was sent for request ${request.id}`
      );
      return;
    }
    if (!config.appBaseUrl) {
      throw new Error(
        "BETTER_AUTH_URL is not set, so no request notice could be addressed"
      );
    }
    const dispatch = emailDispatch(send);
    await dispatch(
      config.staffInbox,
      inventoryRequestSubmittedEmail({
        kind,
        lines: request.lines,
        requesterEmail: request.requester.email,
        requesterName: request.requester.name,
        url: `${config.appBaseUrl}/admin/inventory/requests`,
      })
    );
  } catch (error) {
    console.error(
      `Request notice failed for request ${request.id}`,
      redactQueryError(error)
    );
  }
}
