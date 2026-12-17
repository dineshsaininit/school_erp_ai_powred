/**
 * School profile — single source for branding and contact details shown on the
 * "About school" page and the public admission enquiry page.
 *
 * Only facts the school has confirmed are filled in (name, society, address, phone and
 * email are as printed on the school's admission form). Anything left empty ("")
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
  address: "Ankali-Kolhapur Bypass Road, Jaysingpur, Maharashtra 416101",
  landmark: "Ankali-Kolhapur Bypass Road, Jaysingpur",
  phone: "+91 93260 64523",
  phoneRaw: "919326064523",
  email: "ioschooljsp@gmail.com",
  website: "",
  classes: "Nursery – Class 10",
  board: "",
  medium: "",
  hours: [],          // e.g. [{ day: "Monday – Saturday", time: "08:30 AM – 03:00 PM" }]
  mapUrl: "https://www.google.com/maps/search/?api=1&query=International+Olympiad+School+Jaysingpur",
  // whatsapp: a wa.me link, e.g. "https://wa.me/919326064523", once the school confirms the number is on WhatsApp
  social: { instagram: "", instagramHandle: "", youtube: "", youtubeHandle: "", whatsapp: "" },
  chairman: null,
  principal: null,
};
