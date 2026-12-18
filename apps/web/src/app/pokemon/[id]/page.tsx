import Link from "next/link";
import ProductDetail from "../../../components/ProductDetail";
export default async function PokemonPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const n = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(n))
    return <div className="space-y-4 p-8"><h1 data-testid="product-not-found">Pokémon not found</h1><Link data-testid="product-back" className="underline" href="/">Back to catalog</Link></div>;
  return <ProductDetail kind="pokemon" id={n} />;
}
