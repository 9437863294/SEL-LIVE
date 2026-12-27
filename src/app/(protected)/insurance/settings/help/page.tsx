
'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';

export default function InsuranceHelpPage() {
    return (
        <div className="w-full">
            <PageHeader
                title="Insurance Help & Information"
                description="Learn about different types of project insurance."
                backHref="/insurance/settings"
                backLabel="Back to settings"
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-8">
                <Card>
                    <CardHeader>
                        <CardTitle>Property Insurance</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <Accordion type="single" collapsible className="w-full">
                            <AccordionItem value="item-1">
                                <AccordionTrigger>How it Works</AccordionTrigger>
                                <AccordionContent className="space-y-4">
                                    <div>
                                        <h4 className="font-semibold">Proposal & Issuance</h4>
                                        <p className="text-sm text-muted-foreground">You submit details of property (location, type, value, usage). Insurance company issues a policy with coverage, exclusions, premium, and validity (usually 1 year).</p>
                                    </div>
                                    <div>
                                        <h4 className="font-semibold">Coverage Period</h4>
                                        <p className="text-sm text-muted-foreground">The property is protected against insured risks during the policy term. Any damage/loss should be reported immediately.</p>
                                    </div>
                                    <div>
                                        <h4 className="font-semibold">Claim Process</h4>
                                        <p className="text-sm text-muted-foreground">Report damage → Surveyor inspection → Loss assessment → Claim settlement (repair cost or replacement value, depending on policy).</p>
                                    </div>
                                </AccordionContent>
                            </AccordionItem>
                            <AccordionItem value="item-2">
                                <AccordionTrigger>Key Points on Renewal</AccordionTrigger>
                                <AccordionContent>
                                    <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-2">
                                        <li>Both Property and WC policies are typically yearly.</li>
                                        <li>Timely renewal is critical—a lapse means no coverage.</li>
                                        <li>Premium may change based on claims history or updated property value.</li>
                                        <li>Most insurers offer a grace period (7–30 days), but coverage may not be active until renewal is complete.</li>
                                    </ul>
                                </AccordionContent>
                            </AccordionItem>
                        </Accordion>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>Workmen’s Compensation (WC) Insurance</CardTitle>
                    </CardHeader>
                    <CardContent>
                         <Accordion type="single" collapsible className="w-full">
                            <AccordionItem value="item-1">
                                <AccordionTrigger>How it Works</AccordionTrigger>
                                <AccordionContent className="space-y-4">
                                    <div>
                                        <h4 className="font-semibold">Proposal & Issuance</h4>
                                        <p className="text-sm text-muted-foreground">Employer provides details like number of employees, nature of work, wages, and risk category. Insurer issues policy covering employer’s liability under the WC Act.</p>
                                    </div>
                                    <div>
                                        <h4 className="font-semibold">Coverage Period</h4>
                                        <p className="text-sm text-muted-foreground">Policy is valid usually for 1 year and covers all accidents/injuries occurring during work in this period.</p>
                                    </div>
                                     <div>
                                        <h4 className="font-semibold">Claim Process</h4>
                                        <p className="text-sm text-muted-foreground">If an employee gets injured/dies → employer informs insurer. Insurer verifies details, medical reports, wages, liability under WC Act. Compensation is paid to employee or nominee.</p>
                                    </div>
                                </AccordionContent>
                            </AccordionItem>
                             <AccordionItem value="item-2">
                                <AccordionTrigger>Key Points on Renewal</AccordionTrigger>
                                <AccordionContent>
                                    <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-2">
                                        <li>Annual renewal is standard.</li>
                                        <li>Premium depends on employee strength, payroll, and risk classification.</li>
                                        <li>You must update employee data at each renewal (new joiners, wage changes, etc.).</li>
                                    </ul>
                                </AccordionContent>
                            </AccordionItem>
                        </Accordion>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>Renewing a Fire or Other Project Policy</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ol className="list-decimal pl-5 text-sm text-muted-foreground space-y-2">
                            <li>Open Project Insurance → Renewals Due. It lists what has expired or ends within 30 days; choose Active to renew earlier.</li>
                            <li>Press Renew. The new period starts the day after the current one ends. Change the policy number, insurer, premium and sum insured if they changed.</li>
                            <li>Attach the renewed policy and save. The old period moves to Policy Periods on the policy, and its open task is closed.</li>
                        </ol>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>Labour Licence and Other Licences</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <ol className="list-decimal pl-5 text-sm text-muted-foreground space-y-2">
                            <li>Add the licence under Licences with the project it is for, its validity and the workers it permits.</li>
                            <li>From its apply-before day it reads Renewal Due and a task is raised. Once you have applied, press Record Application: it reads Renewal Applied and is no longer chased.</li>
                            <li>When the new certificate comes, press Record Renewal. The old period is kept under Validity Periods.</li>
                            <li>Validity, fees and when to apply differ by state and change with the law. Set them for each kind of licence under Settings → Licence Types, and go by the dates on the certificate.</li>
                        </ol>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
