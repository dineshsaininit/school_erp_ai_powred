/**
 * School profile — single source for branding and contact details shown on the
 * "About school" page and the public admission enquiry page.
 *
 * Only facts the school has confirmed are filled in. Anything left empty ("")
 * is hidden on screen, so no made-up phone number, email or person is ever
 * shown to parents. Fill in the blanks when the school sends them.
 */
export interface Person { name: string; title: string; heading?: string; message: string }

export const SCHOOL: {
  name: string; short: string; product: string; society: string; tagline: string;
  city: string; address: string; landmark: string;
  phone: string; phoneRaw: string; email: string; website: string;
  classes: string; board: string; medium: string;
  hours: { day: string; time: string }[];
  mapUrl: string;
  social: { instagram: string; instagramHandle: string; youtube: string; youtubeHandle: string; whatsapp: string };
  chairman: Person | null; principal: Person | null;
} = {
  name: "International Olympiad School",
  short: "IOS",
  product: "Aasiom School OS",
  society: "Shivar Education Society",
  tagline: "",
  city: "Jaysingpur",
  address: "Jaysingpur, Kolhapur, Maharashtra",
  landmark: "Jaysingpur, Maharashtra",
  phone: "",          // e.g. "+91 9xxxx xxxxx"
  phoneRaw: "",       // digits only with country code, e.g. "919xxxxxxxxx"
  email: "",
  website: "",
  classes: "Nursery – Class 10",
  board: "",
  medium: "",
  hours: [],          // e.g. [{ day: "Monday – Saturday", time: "08:30 AM – 03:00 PM" }]
  mapUrl: "https://www.google.com/maps/search/?api=1&query=International+Olympiad+School+Jaysingpur",
  social: { instagram: "", instagramHandle: "", youtube: "", youtubeHandle: "", whatsapp: "" },
  chairman: null,
  principal: null,
};
