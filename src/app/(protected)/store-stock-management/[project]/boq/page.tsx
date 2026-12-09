
'use client';

import Link from 'next/link';
import {
  UploadCloud,
  Eye,
  PlusSquare,
  ShieldAlert,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { useParams } from 'next/navigation';
import { useStoreBoqAccess } from '@/components/store-stock-management/use-store-boq-access';
import { Skeleton } from '@/components/ui/skeleton';

interface BoqCardProps {
  item: {
    icon: LucideIcon;
    text: string;
    href: string;
    description: string;
    disabled?: boolean;
  };
}

function BoqCard({ item }: BoqCardProps) {
    const cardContent = (
         <Card
            className={cn(
                "flex flex-col h-full transition-all duration-300 ease-in-out hover:shadow-lg bg-background rounded-xl border-border/80 hover:border-primary/50",
                item.href === '#' || item.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
            )}
            >
            <CardHeader className="flex-row items-center gap-4 space-y-0 p-4">
                <div className="bg-primary/10 p-3 rounded-lg">
                <item.icon className="w-6 h-6 text-primary" />
                </div>
                <div className="flex-1">
                    <CardTitle>{item.text}</CardTitle>
                    <CardDescription className="text-xs">{item.description}</CardDescription>
                </div>
            </CardHeader>
        </Card>
    )

    if (item.href === '#' || item.disabled) {
        return <div className="h-full">{cardContent}</div>;
    }
    
    return (
       <Link href={item.href} className="no-underline h-full">
            {cardContent}
        </Link>
    )
}


export default function BoqPage() {
  const params = useParams();
  const projectSlug = (params?.project as string) || '';
  const access = useStoreBoqAccess(projectSlug);
  const isLoading = access.isLoading;
  
  const boqItems = [
    { icon: UploadCloud, text: 'Import BOQ', href: `/store-stock-management/${projectSlug}/boq/import`, description: 'Upload and process a new BOQ file.', disabled: !access.canImport },
    { icon: Eye, text: 'View BOQ', href: `/store-stock-management/${projectSlug}/boq/view`, description: 'See the details of existing BOQs.', disabled: false },
    { icon: PlusSquare, text: 'Add BOQ Items', href: `/store-stock-management/${projectSlug}/boq/add`, description: 'Manually add items to a BOQ.', disabled: !access.canAdd },
  ];
  
  const canViewModule = access.canView;

  if(isLoading) {
    return (
       <div className="w-full px-4 sm:px-6 lg:px-8">
            <Skeleton className="h-10 w-64 mb-6" />
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
                <Skeleton className="h-28" />
                <Skeleton className="h-28" />
                <Skeleton className="h-28" />
            </div>
       </div>
    )
  }
  
  if(!canViewModule) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-8">
        <PageHeader title="BOQ Management" backHref={`/store-stock-management/${projectSlug}`} backLabel="Back to project dashboard" />
        <Card>
            <CardHeader><CardTitle>Access Denied</CardTitle><CardDescription>You do not have permission to access BOQ management.</CardDescription></CardHeader>
            <CardContent className="flex justify-center p-8"><ShieldAlert className="h-16 w-16 text-destructive" /></CardContent>
        </Card>
      </div>
    );
  }


  return (
    <div className="w-full px-4 sm:px-6 lg:px-8">
      <PageHeader title="BOQ Management" backHref={`/store-stock-management/${projectSlug}`} backLabel="Back to project dashboard" />
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
        {boqItems.map((item) => (
          <BoqCard key={item.text} item={item} />
        ))}
      </div>
    </div>
  );
}
