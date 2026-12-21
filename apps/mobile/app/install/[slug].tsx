import { Redirect, useLocalSearchParams } from "expo-router";
import { appSlugFromRoute } from "@/features/catalog/app-route";

export default function InstallLink() {
  const { slug: slugParam } = useLocalSearchParams<{ slug: string | string[] }>();
  const slug = appSlugFromRoute(slugParam);
  return <Redirect href={slug ? { pathname: "/apps/[slug]", params: { slug } } : "/"} />;
}
