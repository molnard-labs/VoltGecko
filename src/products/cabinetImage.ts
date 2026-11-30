import type { ProductSnapshot } from './types';
import { TRACON_PRODUCTS } from './tracon';
import { SCHNEIDER_PRODUCTS } from './schneider';

const catalogImages = new Map(
  [...TRACON_PRODUCTS, ...SCHNEIDER_PRODUCTS]
    .filter((product) => product.image)
    .map((product) => [`${product.manufacturer}\0${product.reference}`, { image: product.image!, illustrative: !!product.imageIllustrative }])
);

export function cabinetImage(product?: ProductSnapshot) {
  return product && catalogImages.get(`${product.manufacturer}\0${product.reference}`);
}
