import { PreviewPage, parseState } from '../../../../shells/preview'

type Props = {
  params: Promise<{ page: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function Page({ params, searchParams }: Props) {
  const [{ page }, { state }] = await Promise.all([params, searchParams])
  return <PreviewPage kind="developer" slug={page} state={parseState(state)} />
}
