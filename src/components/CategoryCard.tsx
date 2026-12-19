import { ArrowRight } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Category } from '../types/product';
import { ProductArtwork } from './ProductArtwork';

interface CategoryCardProps {
  category: Category;
}

export function CategoryCard({ category }: CategoryCardProps) {
  const { navigate } = useStore();

  return (
    <a
      href={`/products?category=${category.slug}`}
      onClick={(e) => {
        e.preventDefault();
        navigate(`/products?category=${category.slug}`);
      }}
      className="group flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md"
    >
      <div className="aspect-[4/3] w-full overflow-hidden bg-[#ECEEF2]">
        <ProductArtwork
          type={category.image ? 'photo' : 'artwork'}
          src={category.image}
          artworkKey={category.artworkKey}
          alt={`${category.name} category showcase`}
          className="group-hover:scale-105"
        />
      </div>
      <div className="flex items-center justify-between gap-2 px-3.5 py-3">
        <div className="min-w-0">
          <h3 className="truncate font-heading text-sm font-semibold text-[#111827] group-hover:text-[#7C3AED]">
            {category.name}
          </h3>
          <p className="text-xs text-gray-500">{category.itemCountLabel}</p>
        </div>
        <ArrowRight
          className="h-4 w-4 shrink-0 text-gray-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#7C3AED]"
          aria-hidden="true"
        />
      </div>
    </a>
  );
}
