import { Platform } from "react-native";
import { useAvertaFont } from "./fontProfile";

// Font used across the entire app (menu, title, messages, buttons).
// The public web release uses the platform system font.
const primaryFont = {
  regular: {
    fontFamily: useAvertaFont ? "Averta-Regular" : undefined,
    fontWeight: "400",
  },
  semibold: {
    fontFamily: useAvertaFont ? "Averta-Semibold" : undefined,
    fontWeight: "500",
  },
  bold: {
    fontFamily: useAvertaFont ? "Averta-Bold" : undefined,
    // Averta Bold already has the same weight in Safari and Chrome at 500.
    fontWeight: Platform.select({
      native: "600",
      default: useAvertaFont ? "500" : "600",
    }),
  },
};

// Font used for numbers (just for semibold).
// It's the open-source "Inter" font on Android, "San-Francisco" on iOS.
const secondaryFont = {
  semibold: {
    fontFamily: Platform.OS === "android" ? "Inter-SemiBold" : undefined,
    fontWeight: "600",
  },
  bold: {},
  regular: {},
};

export const fonts = {
  primary: primaryFont,
  secondary: secondaryFont,
};
