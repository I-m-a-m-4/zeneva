'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import MarketingHeader from "@/components/layout/marketing-header";
import MarketingFooter from "@/components/layout/marketing-footer";
import { Button } from "@/components/ui/button";
import { InteractiveGrid } from '@/components/interactive-grid';
import { Badge } from "@/components/ui/badge";
import { 
  Users, 
  TrendingUp,
  Zap,
  PartyPopper,
  CheckCircle2,
  MapPin,
  ArrowRight,
  Loader2,
  Sparkles,
  Barcode,
  Package,
  Box,
  Tag,
  Receipt,
  Briefcase,
  Clock,
  Wallet,
  Award,
  CalendarDays,
  ShieldCheck
} from "lucide-react";
import { motion, AnimatePresence } from 'framer-motion';
import { useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { useFirestore } from '@/firebase';

const hqImages = [
  "/zeneva_hq_1.png",
  "/zeneva_hq_2.png",
  "/zeneva_hq_3.png"
];

const values = [
  {
    title: "You will work with the best people.",
    description: "Zenevans are incredibly hard-working and supportive people who want to see you succeed beyond your team.",
    icon: Users,
    bgColor: "bg-orange-100",
    iconColor: "text-orange-600",
    hoverBg: "bg-[#FFF7ED]" // Light Orange
  },
  {
    title: "Your career growth is guaranteed.",
    description: "We are dedicated to ensuring your career growth. Get to work on fun projects, take relevant courses and broaden your skills.",
    icon: Zap,
    bgColor: "bg-pink-100",
    iconColor: "text-pink-600",
    hoverBg: "bg-[#FFF1F2]" // Light Pink
  },
  {
    title: "Explore your skills and creativity.",
    description: "There's an enabling environment for you to explore your creativity and explore other skills at Zeneva.",
    icon: TrendingUp,
    bgColor: "bg-blue-100",
    iconColor: "text-blue-600",
    hoverBg: "bg-[#EFF6FF]" // Light Blue
  },
  {
    title: "Benefit from the best perks.",
    description: "We offer competitive compensation, healthcare, paid time off, and the chance to own equity in the future of commerce.",
    icon: PartyPopper,
    bgColor: "bg-green-100",
    iconColor: "text-emerald-600",
    hoverBg: "bg-[#F0FDF4]" // Light Green
  }
];

const jobs = [
  {
    id: "customer-success-rep",
    title: "Customer Success Representative",
    department: "Customer Success",
    location: "Remote (Nigeria)",
    arrangement: "Remote (Nigeria)",
    type: "Full-time",
    salaryRange: "₦100,000+",
    salaryNote: "Paid monthly, in addition to the performance bonus shown here.",
    commission: "₦200,000",
    commissionNote: "Performance Bonus Per Month",
    applyTime: "3–5 min",
    workingDays: "Monday – Friday & Weekend Shift",
    workingHours: "9:00 AM – 5:00 PM",
    probation: "3 months",
    paymentSchedule: "Monthly, Last Friday of every month",
    statusLabel: "Open · Rolling Applications",
    description:
      "The Customer Success Representative is responsible for ensuring that Business Owners successfully adopt, actively use, and derive value from the Zeneva platform. The role focuses on customer onboarding, product adoption, engagement, retention, and subscription renewals. You will proactively engage assigned Business Owners, identify usage challenges, provide product guidance, and implement follow-up strategies to prevent customer inactivity and churn.",
    responsibilities: [
      "Make outbound calls to customers",
      "Receive calls from customers",
      "Understand customer needs and recommend appropriate solutions",
      "Maintain accurate records of calls and customer conversations",
      "Meet daily, weekly, and monthly sales targets",
      "Maintain professional communication with customers",
      "Implement follow-up strategies to prevent customer inactivity and churn",
      "Proactively identify inactive and at-risk customers and investigate reasons for disengagement",
      "Collaborate with the support department",
      "Collaborate with Business Relationship Managers",
      "Drive ongoing customer engagement",
      "Monitor subscription expiration dates",
      "Collect customer feedback",
      "Handle regular reporting activities"
    ],
    requirements: [
      "Good spoken English",
      "Time-management skills",
      "Excellent verbal and written communication skills",
      "Comfortable speaking with customers on the phone",
      "Ability to follow up consistently",
      "Basic smartphone and internet literacy",
      "Ability to work toward customer recovery and retention",
      "Previous customer support experience is an advantage, but not mandatory",
      "Must have a reliable power source and backup power option to remain available during working hours",
      "Must have reliable internet access with at least one alternative/backup internet connection",
      "Must be able to join video calls, team meetings, training sessions, and other online work activities without frequent connectivity or power disruptions",
      "Experience working with SaaS products, ERP systems, or business management platforms is an added advantage",
      "Proficiency in Microsoft Excel, Google Sheets, and customer management tools",
      "Ability to understand software products and explain their functionality to non-technical users"
    ]
  }
];

export default function CareersPage() {
  const [selectedJob, setSelectedJob] = useState<typeof jobs[0] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [currentHqImage, setCurrentHqImage] = useState(0);
  const firestore = useFirestore();
  const { toast } = useToast();

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentHqImage((prev) => (prev + 1) % hqImages.length);
    }, 6000);
    return () => clearInterval(timer);
  }, []);

  const handleApply = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedJob) return;

    setIsSubmitting(true);
    const formData = new FormData(e.currentTarget);
    const application = {
      jobId: selectedJob.id,
      jobTitle: selectedJob.title,
      name: formData.get('name'),
      email: formData.get('email'),
      phone: formData.get('phone'),
      pitch: formData.get('pitch'),
      portfolio: (formData.get('portfolio') as string) || '',
      createdAt: serverTimestamp(),
      status: 'pending'
    };

    try {
      await addDoc(collection(firestore, 'job_applications'), application);
      toast({
        variant: 'success',
        title: 'Application Received!',
        description: "Your application has been submitted successfully. We'll be in touch!",
      });
      setSelectedJob(null);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Submission Failed',
        description: 'Something went wrong. Please try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white">
      <MarketingHeader />

      <main className="relative">
        <div className="fixed inset-0 grid-lines w-full h-full top-[var(--tauri-title-height,0)] pointer-events-none z-0 opacity-[0.15]"></div>
        
        {/* Hero Section with Interactive Grid Pattern */}
        <section className="relative flex items-center justify-center px-6 pt-48 pb-20 md:py-48 overflow-hidden bg-transparent">
          <div className="absolute inset-0 z-0">
            <InteractiveGrid />
            <div className="aura-background"></div>
            
            {/* Doodle Icons */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-25">
              <motion.div 
                animate={{ y: [0, -20, 0], rotate: [0, 5, 0] }}
                transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
                className="absolute top-[25%] left-[22%]"
              >
                <Barcode className="w-12 h-12 text-slate-400" />
              </motion.div>
              <motion.div 
                animate={{ y: [0, 20, 0], rotate: [0, -10, 0] }}
                transition={{ duration: 7, repeat: Infinity, ease: "easeInOut", delay: 1 }}
                className="absolute top-[35%] right-[22%]"
              >
                <Package className="w-10 h-10 text-slate-400" />
              </motion.div>
              <motion.div 
                animate={{ y: [0, -15, 0], scale: [1, 1.1, 1] }}
                transition={{ duration: 6, repeat: Infinity, ease: "easeInOut", delay: 0.5 }}
                className="absolute bottom-[35%] left-[25%]"
              >
                <Box className="w-8 h-8 text-slate-400" />
              </motion.div>
              <motion.div 
                animate={{ y: [0, 25, 0], rotate: [0, 15, 0] }}
                transition={{ duration: 8, repeat: Infinity, ease: "easeInOut", delay: 1.5 }}
                className="absolute bottom-[30%] right-[25%]"
              >
                <Tag className="w-14 h-14 text-slate-400" />
              </motion.div>
              <motion.div 
                animate={{ opacity: [0.3, 0.6, 0.3], y: [0, -10, 0] }}
                transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                className="absolute top-[50%] left-[18%]"
              >
                <Receipt className="w-10 h-10 text-slate-400" />
              </motion.div>
            </div>
          </div>
          
          <div className="max-w-4xl mx-auto text-center space-y-8 relative z-10">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-slate-200 bg-white shadow-sm transition-all hover:shadow-md animate-in fade-in slide-in-from-bottom-4 duration-700">
              <Sparkles className="h-4 w-4 text-slate-900 fill-slate-900" />
              <span className="text-sm font-semibold tracking-tight text-slate-900 uppercase">Strategic Growth</span>
            </div>
            
            <h1 className="text-5xl md:text-8xl font-black tracking-tight leading-[0.95] text-slate-950 font-dm-sans">
              Join the future <br />
              <span className="text-slate-500">of African retail.</span>
            </h1>
            
            <p className="text-lg md:text-2xl text-slate-600 max-w-2xl mx-auto font-medium leading-relaxed font-dm-sans">
              Zeneva is the operating system for a new era of commerce. Join our mission to empower millions of merchants across the continent.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-4 pt-4">
              <Button asChild size="lg" className="bg-[#1e293b] hover:bg-[#0f172a] text-white rounded-md px-8 py-4 h-auto text-base font-medium tracking-tight shadow-sm transition-all">
                <Link href="#openings" className="font-dm-sans">Explore Openings</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className="border-stone-200 bg-white text-slate-900 hover:text-slate-600 rounded-md px-8 py-4 h-auto text-base font-medium tracking-tight shadow-sm transition-all">
                <Link href="/about/our-mission" className="font-dm-sans">Our Mission</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Joint Vision & Culture Section (Login-style split) */}
        <section className="bg-white border-y border-slate-50">
          <div className="grid grid-cols-1 lg:grid-cols-[0.7fr_1.3fr] min-h-[500px]">
            {/* Left Side: Culture & Values */}
            <div className="flex flex-col justify-center p-8 md:p-12 lg:p-16 bg-white shrink-0">
              <div className="max-w-xl">
                <h2 className="text-3xl md:text-4xl font-bold text-slate-900 font-dm-sans mb-3 tracking-tight">Why work with us?</h2>
                <p className="text-slate-500 font-dm-sans mb-8 text-base">Because the smartest and most talented people in tech are building the future at Zeneva.</p>
                
                <div className="grid grid-cols-1 gap-4">
                  {values.map((value, index) => (
                    <div 
                      key={index} 
                      className="group relative p-5 bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden transition-all duration-500 isolate cursor-pointer hover:border-primary/50"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-10 h-10 ${value.bgColor} ${value.iconColor} rounded-lg flex items-center justify-center shrink-0 relative z-10`}>
                          <value.icon className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-lg font-bold text-slate-900 relative z-10 font-dm-sans tracking-tight">{value.title}</h3>
                          <p className="text-slate-500 text-sm leading-relaxed relative z-10 font-dm-sans">
                            {value.description}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-16 flex items-center gap-4">
                  <Link href="#openings" className="text-primary font-bold flex items-center gap-2 hover:underline font-dm-sans">
                    See Open Positions <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </div>

            {/* Right Side: Architectural Vision Slider */}
            <div className="relative overflow-hidden bg-slate-950 min-h-[400px] lg:min-h-full">
              <AnimatePresence>
                <motion.div
                  key={currentHqImage}
                  initial={{ opacity: 0, scale: 1.1 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 1.5, ease: "easeInOut" }}
                  className="absolute inset-0 w-full h-full"
                >
                  <img 
                    src={hqImages[currentHqImage]} 
                    alt={`Zeneva HQ ${currentHqImage + 1}`} 
                    className="w-full h-full object-cover"
                  />
                  {/* Deep Gradient Overlay for better text readability */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                </motion.div>
              </AnimatePresence>

              {/* Slider Info Overlay */}
              <div className="absolute bottom-12 left-12 z-20">
                <h3 className="text-white text-3xl font-bold font-dm-sans mb-2 tracking-tight">The Zeneva Campus</h3>
                <p className="text-white/70 font-dm-sans text-lg max-w-sm">Designing the environment where African retail is redefined.</p>
                
                <div className="mt-6 flex items-center gap-3">
                  {hqImages.map((_, i) => (
                    <div 
                      key={i}
                      className={`h-1.5 rounded-full transition-all duration-500 ${i === currentHqImage ? 'w-12 bg-primary' : 'w-2 bg-white/30'}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="openings" className="py-24 px-6 bg-white">
          <div className="max-w-5xl mx-auto bg-slate-50 rounded-[2rem] p-6 sm:p-10 md:p-16">
            <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4 text-left">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-primary font-dm-sans mb-2">
                  Now Hiring · 1 Open Role
                </p>
                <h2 className="text-3xl md:text-4xl font-bold text-slate-900 font-dm-sans tracking-tight">
                  Open Position
                </h2>
              </div>
              <Badge className="w-fit bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-50 font-dm-sans font-semibold px-3.5 py-1.5 rounded-full">
                <span className="w-2 h-2 rounded-full bg-emerald-500 mr-2 inline-block animate-pulse" />
                Accepting Applications
              </Badge>
            </div>
            
            <div className="space-y-8">
              {jobs.map((job) => (
                <div 
                  key={job.id} 
                  className="bg-white rounded-2xl p-6 sm:p-8 md:p-10 shadow-sm border-2 border-dashed border-slate-200 space-y-10"
                >
                  {/* Role Header */}
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 pb-8 border-b border-slate-100">
                    <div className="space-y-4 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold font-dm-sans">
                        <span className="px-3 py-1 rounded-full bg-orange-50 text-primary border border-orange-200/70">
                          {job.department}
                        </span>
                        <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 inline-flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-slate-500" />
                          {job.type}
                        </span>
                        <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-500" />
                          {job.location}
                        </span>
                      </div>

                      <h3 className="text-2xl sm:text-3xl font-bold text-slate-900 font-dm-sans tracking-tight">
                        {job.title}
                      </h3>

                      <p className="text-slate-600 text-[15px] leading-relaxed font-dm-sans max-w-3xl">
                        {job.description}
                      </p>
                    </div>

                    <div className="shrink-0 w-full lg:w-auto flex flex-col items-stretch lg:items-end gap-2">
                      <Button 
                        onClick={() => setSelectedJob(job)}
                        className="bg-primary hover:bg-primary/90 text-white rounded-lg px-8 h-12 text-sm font-bold w-full lg:w-auto transition-colors shadow-sm"
                      >
                        Apply Now
                        <ArrowRight className="w-4 h-4 ml-2" />
                      </Button>
                      <span className="text-xs text-slate-400 font-dm-sans text-center lg:text-right">
                        No account or password needed
                      </span>
                    </div>
                  </div>

                  {/* Key Highlights Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-orange-50/60 border border-orange-100">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-orange-700 font-dm-sans mb-1">
                        <Wallet className="w-4 h-4" />
                        Monthly Salary
                      </div>
                      <p className="text-xl font-bold text-slate-900 font-dm-sans">{job.salaryRange}</p>
                      <p className="text-xs text-slate-500 font-dm-sans mt-0.5">+ {job.commission} performance bonus</p>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/70">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 font-dm-sans mb-1">
                        <Briefcase className="w-4 h-4" />
                        Employment
                      </div>
                      <p className="text-xl font-bold text-slate-900 font-dm-sans">{job.type}</p>
                      <p className="text-xs text-slate-500 font-dm-sans mt-0.5">{job.arrangement}</p>
                    </div>

                    <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-100">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700 font-dm-sans mb-1">
                        <Clock className="w-4 h-4" />
                        To Apply
                      </div>
                      <p className="text-xl font-bold text-slate-900 font-dm-sans">{job.applyTime}</p>
                      <p className="text-xs text-slate-500 font-dm-sans mt-0.5">Quick mobile-friendly form</p>
                    </div>
                  </div>

                  {/* Responsibilities & Requirements */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-primary font-dm-sans mb-1">
                        What you&apos;ll do
                      </p>
                      <h4 className="text-xl font-bold text-slate-900 font-dm-sans mb-4">
                        Responsibilities
                      </h4>
                      <ul className="space-y-3">
                        {job.responsibilities.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-3 text-sm text-slate-600 leading-relaxed font-dm-sans">
                            <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-1" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-primary font-dm-sans mb-1">
                        What we&apos;re looking for
                      </p>
                      <h4 className="text-xl font-bold text-slate-900 font-dm-sans mb-4">
                        Requirements
                      </h4>
                      <ul className="space-y-3">
                        {job.requirements.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-3 text-sm text-slate-600 leading-relaxed font-dm-sans">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-1" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Pay & Commission */}
                  <div className="pt-8 border-t border-slate-100">
                    <p className="text-xs font-bold uppercase tracking-wider text-primary font-dm-sans mb-1">
                      Pay &amp; commission
                    </p>
                    <h4 className="text-xl font-bold text-slate-900 font-dm-sans mb-4">
                      Compensation
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-5 rounded-xl bg-slate-50 border border-slate-200/70">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 font-dm-sans mb-2">
                          <Wallet className="w-4 h-4 text-primary" />
                          Salary Range
                        </div>
                        <p className="text-2xl font-bold text-slate-900 font-dm-sans">{job.salaryRange}</p>
                        <p className="text-sm text-slate-600 font-dm-sans mt-1">{job.salaryNote}</p>
                      </div>

                      <div className="p-5 rounded-xl bg-slate-50 border border-slate-200/70">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 font-dm-sans mb-2">
                          <Award className="w-4 h-4 text-emerald-600" />
                          Commission
                        </div>
                        <p className="text-2xl font-bold text-slate-900 font-dm-sans">{job.commission}</p>
                        <p className="text-sm text-slate-600 font-dm-sans mt-1">{job.commissionNote}</p>
                      </div>
                    </div>
                  </div>

                  {/* Employment Terms */}
                  <div className="pt-8 border-t border-slate-100">
                    <p className="text-xs font-bold uppercase tracking-wider text-primary font-dm-sans mb-1">
                      Employment terms
                    </p>
                    <h4 className="text-xl font-bold text-slate-900 font-dm-sans mb-4">
                      The Details
                    </h4>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 font-dm-sans">
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">Employment type</dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.type}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">Location</dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.location}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">Work arrangement</dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.arrangement}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                          <CalendarDays className="w-3.5 h-3.5 text-slate-400" />
                          Working days
                        </dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.workingDays}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          Working hours
                        </dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.workingHours}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                          Probation period
                        </dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.probation}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-100 sm:col-span-2">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">Payment schedule</dt>
                        <dd className="text-sm font-bold text-slate-900 mt-1">{job.paymentSchedule}</dd>
                      </div>
                      <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-100">
                        <dt className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Application status</dt>
                        <dd className="text-sm font-bold text-emerald-800 mt-1">{job.statusLabel}</dd>
                      </div>
                    </dl>
                  </div>

                  {/* Bottom Application CTA */}
                  <div className="rounded-xl bg-[#1e293b] p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 text-white">
                    <div className="space-y-1.5">
                      <h4 className="text-xl font-bold font-dm-sans tracking-tight">Ready to get started?</h4>
                      <p className="text-sm text-slate-300 font-dm-sans max-w-xl">
                        Takes about {job.applyTime} on your phone or computer. No account or password needed — you&apos;ll get updates by email and WhatsApp.
                      </p>
                    </div>
                    <Button 
                      onClick={() => setSelectedJob(job)}
                      className="bg-primary hover:bg-primary/90 text-white rounded-lg px-8 h-12 text-sm font-bold w-full md:w-auto shrink-0 transition-colors"
                    >
                      Start Application
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-16 text-center">
              <p className="text-slate-500 font-dm-sans mb-4">Don&apos;t see a role that fits? We&apos;re always looking for geniuses.</p>
              <a href="mailto:careers@zeneva.space" className="text-emerald-600 font-bold flex items-center justify-center gap-2 hover:underline">
                careers@zeneva.space <ArrowRight className="w-5 h-5" />
              </a>
            </div>
          </div>
        </section>

      </main>
      {/* Application Dialog */}
      <Dialog open={!!selectedJob} onOpenChange={(open) => !open && setSelectedJob(null)}>
        <DialogContent className="sm:max-w-[500px] rounded-xl p-0 overflow-hidden border-none shadow-2xl">
          <div className="bg-stone-950 p-6 text-white relative overflow-hidden">
            <div className="absolute top-0 right-0 p-4 opacity-5">
              <Sparkles className="w-16 h-16 text-white" />
            </div>
            <DialogHeader className="relative z-10 text-left">
              <DialogTitle className="text-xl font-bold font-dm-sans text-white tracking-tight">Apply for {selectedJob?.title}</DialogTitle>
              <DialogDescription className="text-white/60 text-xs font-medium font-dm-sans mt-1">
                Tell us why you're the perfect fit for the Zeneva team.
              </DialogDescription>
            </DialogHeader>
          </div>
          
          <form onSubmit={handleApply} className="p-6 space-y-4 bg-white font-dm-sans">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="name" className="text-slate-900 font-bold text-[10px] uppercase tracking-wider">Full Name</Label>
                <Input id="name" name="name" required placeholder="John Doe" className="h-10 rounded-lg border-2 border-dashed border-slate-200 focus:border-primary focus:ring-0 transition-all bg-slate-50/50 text-sm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="email" className="text-slate-900 font-bold text-[10px] uppercase tracking-wider">Email Address</Label>
                <Input id="email" name="email" type="email" required placeholder="john@example.com" className="h-10 rounded-lg border-2 border-dashed border-slate-200 focus:border-primary focus:ring-0 transition-all bg-slate-50/50 text-sm" />
              </div>
            </div>
            
            <div className="space-y-1">
              <Label htmlFor="phone" className="text-slate-900 font-bold text-[10px] uppercase tracking-wider">Phone / WhatsApp Number</Label>
              <Input id="phone" name="phone" required placeholder="+234 ..." className="h-10 rounded-lg border-2 border-dashed border-slate-200 focus:border-primary focus:ring-0 transition-all bg-slate-50/50 text-sm" />
            </div>
 
            <div className="space-y-1">
              <Label htmlFor="portfolio" className="text-slate-900 font-bold text-[10px] uppercase tracking-wider">LinkedIn / CV Link (Optional)</Label>
              <Input id="portfolio" name="portfolio" placeholder="https://..." className="h-10 rounded-lg border-2 border-dashed border-slate-200 focus:border-primary focus:ring-0 transition-all bg-slate-50/50 text-sm" />
            </div>
 
            <div className="space-y-1">
              <Label htmlFor="pitch" className="text-slate-900 font-bold text-[10px] uppercase tracking-wider">Why You&apos;re a Great Fit</Label>
              <Textarea id="pitch" name="pitch" required placeholder="Tell us about your communication, customer engagement, or SaaS experience, and confirm your power & internet readiness..." className="min-h-[100px] rounded-lg border-2 border-dashed border-slate-200 focus:border-primary focus:ring-0 transition-all bg-slate-50/50 p-3 text-sm resize-none" />
            </div>
 
            <Button 
              type="submit" 
              disabled={isSubmitting}
              className="w-full h-12 bg-primary hover:bg-primary/90 text-white rounded-lg text-sm font-bold shadow-lg shadow-primary/20 transition-all active:scale-95"
            >

              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  Submit Application
                  <CheckCircle2 className="ml-2 h-5 w-5" />
                </>
              )}
            </Button>
            <p className="text-center text-xs text-slate-400 font-medium">By submitting, you agree to Zeneva's recruitment policy.</p>
          </form>
        </DialogContent>
      </Dialog>

      <MarketingFooter />
    </div>
  );
}
