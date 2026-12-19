import type { Category } from '../types/product';

export const HERO_BANNER_IMAGE = '/src/assets/images/skart_hero_collection_1797659874691.jpg';

export const CATEGORIES: Category[] = [
  {
    slug: 'electronics',
    name: 'Electronics',
    description: 'Studio headphones, smart wearables, desk chargers, and everyday audio.',
    itemCountLabel: '3 items',
    image: '/src/assets/images/product_electronics_headphones_1797659875159.jpg',
    accentHex: '#7C3AED',
  },
  {
    slug: 'fashion',
    name: 'Fashion',
    description: 'Structured overshirts, breathable knitwear, and modular everyday layers.',
    itemCountLabel: '3 items',
    image: '/src/assets/images/product_fashion_jacket_1797659875350.jpg',
    accentHex: '#111827',
  },
  {
    slug: 'shoes',
    name: 'Shoes',
    description: 'Knit running trainers, court sneakers, and cushioned city walkers.',
    itemCountLabel: '3 items',
    image: '/src/assets/images/product_shoes_sneakers_1797659876129.jpg',
    accentHex: '#F97316',
  },
  {
    slug: 'beauty',
    name: 'Beauty',
    description: 'Botanical serums, barrier moisturizers, and minimalist daily skincare.',
    itemCountLabel: '3 items',
    image: '/src/assets/images/product_beauty_serum_1797659876615.jpg',
    accentHex: '#7C3AED',
  },
  {
    slug: 'home-kitchen',
    name: 'Home & Kitchen',
    description: 'Gooseneck kettles, stoneware mugs, and thoughtful countertop essentials.',
    itemCountLabel: '3 items',
    image: '/src/assets/images/product_home_kettle_1797659876599.jpg',
    accentHex: '#111827',
  },
  {
    slug: 'toys',
    name: 'Toys',
    description: 'Creative building sets, STEM desk kits, and wooden heirloom puzzles.',
    itemCountLabel: '3 items',
    artworkKey: 'toy-blocks',
    accentHex: '#F97316',
  },
  {
    slug: 'lifestyle',
    name: 'Lifestyle',
    description: 'Travel tumblers, weekender totes, and tactile everyday carry goods.',
    itemCountLabel: '3 items',
    artworkKey: 'lifestyle-tumbler',
    accentHex: '#7C3AED',
  },
];
