import { SECURITY_GUIDE_SECTIONS } from "@/content/legal";
import { ContentSections } from "@/components/content-page";
import { PageHeader } from "@/components/kit";

export default function Security() {
  return (
    <div>
      <PageHeader kicker="Field manual" title="Security & front-running guide">How keys get stolen in the minutes after a puzzle is solved, and how to not be the next example.</PageHeader>
      <ContentSections sections={SECURITY_GUIDE_SECTIONS} toc />
    </div>
  );
}
