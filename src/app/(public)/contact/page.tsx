import type { Metadata } from "next";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { CONTACT_EMAIL, SITE_URL } from "@/lib/seo/site-config";

export const metadata: Metadata = {
  title: "Contact Us - SafeNest Toys",
  description:
    "Get in touch with the SafeNest Toys team. Questions about toy safety, partnerships, or feedback — we'd love to hear from you.",
  ...generateOpenGraphMeta({
    title: "Contact Us - SafeNest Toys",
    description:
      "Get in touch with the SafeNest Toys team. Questions about toy safety, partnerships, or feedback — we'd love to hear from you.",
    url: `${SITE_URL}/contact`,
  }),
};

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 md:px-6 lg:px-8">
      {/* Hero */}
      <header className="mb-12">
        <h1 className="text-4xl font-semibold tracking-tight text-foreground mb-4">
          Contact Us
        </h1>
        <p className="text-lg text-muted-foreground leading-relaxed">
          Have a question about toy safety, want to suggest a product for
          review, or just want to say hello? We&apos;d love to hear from you.
        </p>
      </header>

      <div className="grid gap-12 md:grid-cols-5">
        {/*
          Email only. The form that was here posted to "#" with no handler, so
          every message sent through it was lost (F-02).
        */}
        <section className="md:col-span-3" aria-labelledby="contact-email-heading">
          <h2
            id="contact-email-heading"
            className="text-2xl font-semibold text-foreground mb-6"
          >
            Email us
          </h2>
          <p className="text-base text-muted-foreground leading-relaxed">
            The way to reach us is email:{" "}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="text-primary-600 hover:text-primary-700 underline underline-offset-2"
            >
              {CONTACT_EMAIL}
            </a>
            .
          </p>
        </section>

        {/* Sidebar Info */}
        <aside className="md:col-span-2 space-y-8">
          {/* Contact Info */}
          <section aria-labelledby="contact-info-heading">
            <h2
              id="contact-info-heading"
              className="text-lg font-semibold text-foreground mb-3"
            >
              Contact details
            </h2>
            <dl className="space-y-3 text-sm text-muted-foreground">
              <div>
                <dt className="font-medium text-foreground">Email</dt>
                <dd>
                  <a
                    href={`mailto:${CONTACT_EMAIL}`}
                    className="text-primary-600 hover:text-primary-700 underline underline-offset-2"
                  >
                    {CONTACT_EMAIL}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="font-medium text-foreground">Response Time</dt>
                <dd>We typically respond within 1–2 business days.</dd>
              </div>
            </dl>
          </section>

          {/* FAQ */}
          <section aria-labelledby="faq-heading">
            <h2
              id="faq-heading"
              className="text-lg font-semibold text-foreground mb-3"
            >
              Frequently Asked Questions
            </h2>
            <dl className="space-y-4 text-sm">
              <div>
                <dt className="font-medium text-foreground">
                  How do I suggest a toy for review?
                </dt>
                <dd className="text-muted-foreground mt-1">
                  Email us at {CONTACT_EMAIL}{" "}with &ldquo;Review Request&rdquo;
                  in the subject line. We prioritize toys popular with our community.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-foreground">
                  How do I report a safety concern?
                </dt>
                <dd className="text-muted-foreground mt-1">
                  Email us directly at {CONTACT_EMAIL}{" "}with &ldquo;Safety
                  Concern&rdquo; in the subject line. We treat these with urgency.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-foreground">
                  Do you accept sponsored content?
                </dt>
                <dd className="text-muted-foreground mt-1">
                  No. All reviews and editorial content are independently
                  produced. See our About page for our full editorial policy.
                </dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}
