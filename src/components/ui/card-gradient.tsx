
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ReactNode } from "react";

interface CardGradientProps {
  className?: string;
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}

export function CardGradient({
  className,
  title,
  description,
  footer,
  children,
}: CardGradientProps) {
  return (
    <Card 
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900 shadow-sm",
        className
      )}
    >
      {(title || description) && (
        <CardHeader>
          {title && <CardTitle>{title}</CardTitle>}
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
      )}
      <CardContent className="px-4 pt-5 sm:px-6">{children}</CardContent>
      {footer && <CardFooter>{footer}</CardFooter>}
    </Card>
  );
}
