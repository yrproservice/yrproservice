import test from "node:test";
import assert from "node:assert/strict";
import { validateTeamPublishApproval } from "../functions/_utils/cms-content-validation.js";
import { teamCmsTemplate } from "../src/data/teamCmsTemplate.js";

function teamContent() {
  return JSON.parse(JSON.stringify(teamCmsTemplate));
}

test("Team page can publish with all four role descriptions and unapproved photo placeholders", () => {
  const content = teamContent();
  const roles = content.sections[0].content.people.items;
  for (const role of roles) {
    role.approvedForPublication = false;
    role.approvedImageUrl = "";
  }

  assert.equal(validateTeamPublishApproval(content, true), null);
});

test("Team page can publish when role photos are absent and will render placeholders", () => {
  const content = teamContent();
  const roles = content.sections[0].content.people.items;
  for (const role of roles) {
    role.image = "";
    role.approvedForPublication = false;
    role.approvedImageUrl = "";
  }

  assert.equal(validateTeamPublishApproval(content, true), null);
});

test("Team page rejects a photo marked approved when its approved URL does not match", () => {
  const content = teamContent();
  const role = content.sections[0].content.people.items[0];
  role.approvedForPublication = true;
  role.approvedImageUrl = "/assets/different-photo.jpg";

  assert.match(
    validateTeamPublishApproval(content, true),
    /must match its explicitly approved image URL/,
  );
});

test("Team page rejects an approved photo with an invalid URL", () => {
  const content = teamContent();
  const role = content.sections[0].content.people.items[0];
  role.image = "http://example.com/photo.jpg";
  role.approvedForPublication = true;
  role.approvedImageUrl = role.image;

  assert.match(
    validateTeamPublishApproval(content, true),
    /must be a valid site or HTTPS image/,
  );
});

test("Team page still requires all four role identities in the approved order", () => {
  const content = teamContent();
  content.sections[0].content.people.items.pop();

  assert.match(
    validateTeamPublishApproval(content, true),
    /All four required Team role identities must be present/,
  );
});
