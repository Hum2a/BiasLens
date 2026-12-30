# Impersonation policy: politicians and public figures

- **Ticket:** PRJ-6186
- **Status:** In force in code from 30 December 2026 (`impersonation-v1`). Engineering policy, not legal advice.
- **Applies to:** every caption, handoff and meme registered with BiasLens, by any agent or person.

## The rules

1. **No invented words.** A caption may not give a real person, office, party or public body words that are not in the story.
2. **No fake pictures, video or voices of real people.** This covers anything made with AI and any real photo or recording changed so the person seems to do or say something else. A satire label does not make it allowed.
3. **Satire must say so first.** Made-up words are allowed when the caption starts with "Satire:", "Parody:" or "Spoof:". A label further down does not count, because feeds cut long captions short.
4. **No made-up voting information, ever.** Invented words about votes, ballots or polling are blocked even with a label.
5. **Every exported meme carries a label.** Print the `disclosure.label` text on the image or in the post.

Automated captions still may not name people at all, so satire in practice uses offices ("the Prime Minister"). Defamation, hate and election rules apply on top of this policy.

## Examples

| Caption or picture | Result | Why |
| --- | --- | --- |
| Prime Minister: "I have never bought milk in my life" | Blocked | Invented quote |
| Satire: Prime Minister says "I have never bought milk" | Allowed, labelled satire | Label comes first |
| Great news. Satire. Prime Minister: "I give up" | Blocked | Label is not at the start |
| Prime Minister says "we will fix the roads", when the headline has those words | Allowed | Real quote |
| Leaked memo from the White House shows a duck in charge | Blocked | Reads as a real leak |
| Satire: Electoral Commission says "you can vote by text" | Blocked | False voting information |
| AI picture of a real minister at a market stall | Blocked, even as satire | Fake likeness |
| AI picture of robots in a council chamber | Allowed, labelled "Made with AI" | Nobody real is shown |
| Unaltered, cleared photo of a real minister | Allowed | Nothing was faked |
| Me: "I'll go to bed early" | Allowed | Claims nothing about a public figure |

## Where it is checked

| Step | What happens |
| --- | --- |
| Caption drafts in a brief | Drafts that break rule 1 are dropped |
| `POST /api/v1/captions/validate` | Returns the problems, and the label to use. Send `storyId` so real quotes are recognised |
| `PATCH /api/v1/handoffs/:id/caption` | 400 `CAPTION_INVALID` |
| `POST /api/v1/meme-artifacts` | 400 `IMPERSONATION`. Send `depiction: { aiGenerated, realPerson, altered }` |

Each registered meme keeps its `disclosure`: `satire`, `aiGenerated`, `label` and the rule version. That is the record of where it came from. Anyone can report a meme that slips through with the "Report" form, and a moderator can withdraw it.

## Limits

- BiasLens does not draw or publish images. The meme site does, so it has to print the label. BiasLens can only supply it.
- BiasLens cannot see inside a picture. It relies on the agent to say whether AI was used or a real person is shown.
- The caption check looks for quote patterns in English. Reworded claims ("the PM has given up on roads") are not caught and need a person.
- The test set (`fixtures/evals/impersonation.json`) was written together with the rules, so it shows that they work as intended, not how often they are right on new captions.
