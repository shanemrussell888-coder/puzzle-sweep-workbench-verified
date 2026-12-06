import { COPYRIGHT_NOTICE, LEGAL_JURISDICTION, TERMS_VERSION } from "@workspace/btc-core";
import { LEGAL_SECTIONS } from "@/content/legal";
import { ContentSections } from "@/components/content-page";
import { PageHeader } from "@/components/kit";

export default function Legal() {
  return (
    <div>
      <PageHeader kicker={"Terms version " + TERMS_VERSION} title="Legal">{COPYRIGHT_NOTICE} Jurisdiction: {LEGAL_JURISDICTION}.</PageHeader>
      <ContentSections sections={LEGAL_SECTIONS} toc />
    </div>
  );
}
