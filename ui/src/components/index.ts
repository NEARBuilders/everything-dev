export { ConfirmDialog } from "./confirm-dialog";
export { DocumentFallback } from "./document-fallback";
export { EmptyState } from "./empty-state";
export { InfoPopover, type InfoPopoverLink } from "./info-popover";
export { InfoRow } from "./info-row";
export { formatLocalDate, LocalDate, useLocalDate } from "./local-date";
export { Markdown, type MarkdownVariant } from "./markdown";
export { RootError } from "./root-error";
export { RootNotFound } from "./root-not-found";
export { RouterError, shouldShowErrorDetails } from "./router-error";
export {
  type Step,
  StepList,
  type StepState,
  useStepper,
} from "./stepper";
export { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
export { Badge } from "./ui/badge";
export {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./ui/breadcrumb";
export { Button } from "./ui/button";
export {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./ui/card";
export { Checkbox } from "./ui/checkbox";
export { Chip } from "./ui/chip";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
export {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "./ui/field";
export { Input } from "./ui/input";
export {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "./ui/input-group";
export {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemHeader,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "./ui/item";
export { Label } from "./ui/label";
export { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
export { ScrollArea, ScrollBar } from "./ui/scroll-area";
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
export { Separator } from "./ui/separator";
export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./ui/sheet";
export { Skeleton } from "./ui/skeleton";
export { Spinner } from "./ui/spinner";
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./ui/table";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
export { Textarea } from "./ui/textarea";
export { Toggle, toggleVariants } from "./ui/toggle";
export { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
export { UnderConstruction } from "./under-construction";

// KEEP: `ui/sidebar` is excluded — an application sidebar is core chrome
// (ADR 0059 §2: the host provides no fixed application sidebar), not a
// generic primitive for composed UIs.
// KEEP: `ui/sonner` is excluded — the Toaster mounts once in the core root
// (ADR 0037); consumers call `toast()` from the shared sonner singleton and
// must not mount a second Toaster.
