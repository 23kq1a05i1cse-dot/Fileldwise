export const cropImageByName = Object.freeze({
  rice: "/assets/crops/rice.svg",
  maize: "/assets/crops/maize.svg",
  chickpea: "/assets/crops/chickpea.svg",
  kidneybeans: "/assets/crops/kidneybeans.svg",
  pigeonpeas: "/assets/crops/pigeonpeas.svg",
  mothbeans: "/assets/crops/mothbeans.svg",
  mungbean: "/assets/crops/mungbean.svg",
  blackgram: "/assets/crops/blackgram.svg",
  lentil: "/assets/crops/lentil.svg",
  pomegranate: "/assets/crops/pomegranate.svg",
  banana: "/assets/crops/banana.svg",
  mango: "/assets/crops/mango.svg",
  grapes: "/assets/crops/grapes.svg",
  watermelon: "/assets/crops/watermelon.svg",
  muskmelon: "/assets/crops/muskmelon.svg",
  apple: "/assets/crops/apple.svg",
  orange: "/assets/crops/orange.svg",
  papaya: "/assets/crops/papaya.svg",
  coconut: "/assets/crops/coconut.svg",
  cotton: "/assets/crops/cotton.svg",
  jute: "/assets/crops/jute.svg",
  coffee: "/assets/crops/coffee.svg",
});

export const CROP_FALLBACK_IMAGE = "/assets/crops/crop-fallback.svg";

export function getCropImageSrc(cropName) {
  const key = String(cropName ?? "").trim().toLocaleLowerCase().replace(/[\s_-]+/g, "");
  return cropImageByName[key] || CROP_FALLBACK_IMAGE;
}
