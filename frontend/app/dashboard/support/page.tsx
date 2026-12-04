import { ArrowUpRight, Bug, CircleHelp, GitFork, ListChecks } from "lucide-react";

import { SettingsGroup, SettingsRow } from "@/components/features/settings/SettingsRows";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";

const repositoryUrl = "https://github.com/itxkarthik/cognolith";

const supportLinks = [
  { title: "Report a bug", description: "Create an issue with steps to reproduce the problem.", icon: Bug, action: "New issue", href: `${repositoryUrl}/issues/new?title=%5BBug%5D%20` },
  { title: "Request a feature", description: "Suggest an improvement or a new workflow.", icon: CircleHelp, action: "New request", href: `${repositoryUrl}/issues/new?title=%5BFeature%5D%20` },
  { title: "Browse open issues", description: "Check whether a question or problem is already tracked.", icon: ListChecks, action: "View issues", href: `${repositoryUrl}/issues` },
];

const icon = "size-4 shrink-0 text-mute";

export default function SupportPage() {
  return (
    <PagePanel>
      <PageHeader title="Support" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-7 px-4 pb-10 pt-6 md:px-8 md:pt-7">
          <p className="text-mute">Support, bug reports and feature requests go through GitHub Issues.</p>

          <SettingsGroup title="Project">
            <SettingsRow leading={<GitFork aria-hidden="true" className={icon} strokeWidth={1.75} />} label="Cognolith" hint="Source code, documentation, releases and project history.">
              <Button asChild variant="outline" size="sm">
                <a href={repositoryUrl} target="_blank" rel="noreferrer">
                  Repository
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </Button>
            </SettingsRow>
            {supportLinks.map((item) => (
              <SettingsRow key={item.title} leading={<item.icon aria-hidden="true" className={icon} strokeWidth={1.75} />} label={item.title} hint={item.description}>
                <Button asChild variant="outline" size="sm">
                  <a href={item.href} target="_blank" rel="noreferrer">
                    {item.action}
                    <ArrowUpRight aria-hidden="true" />
                  </a>
                </Button>
              </SettingsRow>
            ))}
          </SettingsGroup>

          <SettingsGroup title="Before posting an issue">
            <ol className="flex list-decimal flex-col gap-1.5 py-3.5 pl-9 pr-4 marker:font-mono marker:text-xs marker:text-mute">
              <li>Describe what you were trying to do.</li>
              <li>Include steps that reproduce the behavior.</li>
              <li>Add relevant error text, logs or screenshots. Remove anything private first.</li>
            </ol>
          </SettingsGroup>
        </div>
      </div>
    </PagePanel>
  );
}
