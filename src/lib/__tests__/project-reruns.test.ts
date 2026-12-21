import { describe, expect, it } from "vitest";
import type { RerunProject } from "../project-reruns";
import { rerunDate } from "../project-reruns";

const project: RerunProject = {
  archivedAt: "2026-06-12T17:00:00.000Z",
  id: "p-1",
  publishedAt: "2025-09-24T17:00:00.000Z",
  softDeleted: false,
  status: "archived",
  title: "Fish ladder telemetry",
};

describe("rerunDate", () => {
  it("gives the date of the status the project is in", () => {
    expect(rerunDate(project)).toEqual({
      value: project.archivedAt,
      verb: "archived",
    });
    // Republished: it still carries the date it was once archived.
    expect(rerunDate({ ...project, status: "published" })).toEqual({
      value: project.publishedAt,
      verb: "published",
    });
  });

  it("gives none for a date not on file, or any other status", () => {
    expect(rerunDate({ ...project, archivedAt: null })).toBeNull();
    expect(rerunDate({ ...project, status: "draft" })).toBeNull();
  });
});
