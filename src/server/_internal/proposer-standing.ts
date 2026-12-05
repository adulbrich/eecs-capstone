import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { db } from "#/db";
import { projectStatusHistory, projects, user } from "#/db/schema";
import type { ProjectStatus } from "#/lib/vocabularies";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The pool or an open transaction: the submit rechecks inside its own. */
export type Executor = typeof db | Tx;

/**
 * The statuses that mean a project was accepted (#783). A project in one now,
 * or with a history row into one, makes its proposer a returning one for
 * good: sending it back or soft deleting it later does not undo that.
 */
export const ACCEPTED_STATUSES = [
  "approved",
  "published",
  "archived",
] as const satisfies readonly ProjectStatus[];

/** `ACCEPTED_STATUSES` as a SQL list, for an `in (...)`. */
export const acceptedList = sql.join(
  ACCEPTED_STATUSES.map((s) => sql`${s}`),
  sql`, `
);

/**
 * The SQL test that a project row, under `alias`, belongs to the person at
 * `address`: through the account at that address, or through the stored
 * address where no account is linked. The stored address is lowercase on
 * write (ADR-0015) and compared as it is, so it uses its index; only
 * `user.email` keeps its `lower()`.
 */
export function ownedByPerson(alias: SQL, address: SQL): SQL {
  return sql`(
    ${alias}.proposer_id in (
      select ${user.id} from ${user} where lower(${user.email}) = ${address}
    )
    or (${alias}.proposer_id is null and ${alias}.proposer_email = ${address})
  )`;
}

/** Whether a project row, under `alias`, was ever accepted. */
export function everAccepted(alias: SQL): SQL {
  return sql`(
    ${alias}.status in (${acceptedList})
    or exists (
      select 1 from ${projectStatusHistory} h
      where h.project_id = ${alias}.id and h.new_status in (${acceptedList})
    )
  )`;
}

/**
 * Where a proposer stands, derived on every read and never stored (#783).
 *
 * `isNew`: none of the person's projects has ever been approved, soft deleted
 * ones included. No role, email domain or answer changes it, so staff and
 * students who propose are new on the same terms as anyone.
 *
 * `hasSubmitted`: one of the person's projects has a history row into
 * submitted, which is what an import lacks, since it was never submitted in
 * this app.
 */
export interface ProposerStanding {
  /** The address staff would write to: the account's, else the stored one. */
  address: string;
  hasSubmitted: boolean;
  isNew: boolean;
}

/**
 * The standing of whoever a project belongs to, or null when nobody is on
 * file. The person is the linked account, by its address, or the stored
 * address when no account is linked. One round trip, on the pool or inside a
 * transaction.
 */
export async function readProposerStanding(
  exec: Executor,
  proposer: { proposerEmail: string | null; proposerId: string | null }
): Promise<ProposerStanding | null> {
  if (!(proposer.proposerId || proposer.proposerEmail)) {
    return null;
  }
  const address = sql`person.address`;
  const result = await exec.execute<{
    address: string | null;
    has_submitted: boolean;
    ever_accepted: boolean;
  }>(sql`
    with person as (
      select coalesce(
        (select lower(${user.email}) from ${user} where ${user.id} = ${proposer.proposerId}),
        ${proposer.proposerEmail}::text
      ) as address
    ),
    mine as (
      select p.id, p.status from ${projects} p, person
      where person.address is not null and ${ownedByPerson(sql`p`, address)}
    )
    select
      (select address from person) as address,
      exists (select 1 from mine p where ${everAccepted(sql`p`)}) as ever_accepted,
      exists (
        select 1 from ${projectStatusHistory} h
        join mine on mine.id = h.project_id
        where h.new_status = 'submitted'
      ) as has_submitted
  `);
  const [row] = result.rows;
  if (!row?.address) {
    return null;
  }
  return {
    address: row.address,
    hasSubmitted: row.has_submitted,
    isNew: !row.ever_accepted,
  };
}

/**
 * Whether the submit dialog asks how they heard about us: a new proposer none
 * of whose projects has ever been submitted here. Every other submit and
 * every resubmit asks nothing.
 */
export function asksReferral(standing: ProposerStanding | null): boolean {
  return !!standing && standing.isNew && !standing.hasSubmitted;
}
