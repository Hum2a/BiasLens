import { z } from "zod";

/**
 * Images a meme maker may actually use (MemeBrief `images`).
 *
 * Publisher photos stay out: feeds allow headline, link and short excerpt only. `usable` therefore carries a feed image
 * only when the source registry records it as licensed, owned or CC0, and `searches` links to free-to-use results
 * (CC0 or public domain) for the subject. Nothing is fetched or stored here.
 */
export const BRIEF_IMAGES_VERSION = "brief-images-v1";
export const BRIEF_IMAGE_RIGHTS = ["licensed", "owned", "cc0"] as const;

export const StoryImageSchema = z.object({
  url: z.string().url(),
  rights: z.enum(BRIEF_IMAGE_RIGHTS),
  altText: z.string().max(300).nullable().optional(),
});
export type StoryImage = z.infer<typeof StoryImageSchema>;

export const BriefImagesSchema = z.object({
  version: z.string(),
  usable: z.array(StoryImageSchema.extend({ sourceName: z.string(), credit: z.string() })).max(4),
  searches: z.array(z.object({ provider: z.enum(["openverse", "wikimedia_commons"]), query: z.string(), url: z.string().url(), licences: z.array(z.string()) })).max(4),
  note: z.string(),
});
export type BriefImages = z.infer<typeof BriefImagesSchema>;

export function isUsableImageRights(rights: string | undefined | null): rights is StoryImage["rights"] {
  return (BRIEF_IMAGE_RIGHTS as readonly string[]).includes(rights ?? "");
}

/** Search links limited to CC0/public-domain results. */
export function freeImageSearches(query: string): BriefImages["searches"] {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!q) return [];
  return [
    { provider: "openverse", query: q, url: `https://openverse.org/search/image?${new URLSearchParams({ q, license: "cc0,pdm" })}`, licences: ["cc0", "pdm"] },
    // P275 = copyright licence, Q6938433 = CC0 on Wikidata.
    {
      provider: "wikimedia_commons",
      query: q,
      url: `https://commons.wikimedia.org/w/index.php?${new URLSearchParams({ title: "Special:MediaSearch", type: "image", search: `${q} haswbstatement:P275=Q6938433` })}`,
      licences: ["cc0"],
    },
  ];
}
