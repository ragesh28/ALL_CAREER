# All Career

<a href="https://ragesh28.github.io/ALL_CAREER/">
  <img src="./docs/readme/overview.svg" width="1040" alt="Find the jobs that fit. All Career brings listings from job boards, employer websites, Telegram, and public hiring flyers into one search." />
</a>

<p><a href="https://ragesh28.github.io/ALL_CAREER/">
  <img src="./docs/readme/open-all-career.svg" width="204" height="44" alt="Open the All Career website" />
</a></p>

## <a href="#see-when-a-job-was-posted-and-what-it-requires"><img src="./docs/readme/section-accent.svg" width="33" height="19" alt="Link to this section" /></a>See when a job was posted and what it requires

Job openings are spread across portals, employer career pages, and community posts. On LinkedIn and Indeed, the exact years of experience can be inside the description. All Career brings listings into one search and puts the posting date, location, and experience requirement on the job card when the source provides them. [LinkedIn job search guide](https://www.linkedin.com/help/linkedin/answer/a507441/filter-and-sort-job-search-results) · [Indeed job search guide](https://www.indeed.com/career-advice/finding-a-job/how-does-indeed-work)

<img src="./docs/readme/job-card.svg" width="1040" alt="Example job card for a Software Engineer in Chennai. The card shows that the job was posted two days ago and requires a minimum of three years of experience." />

## <a href="#from-discovery-to-application"><img src="./docs/readme/section-accent.svg" width="33" height="19" alt="Link to this section" /></a>From discovery to application

1. **Find jobs across sources.** All Career collects openings from Naukri, LinkedIn, Indeed, other job boards, employer career sites, public Telegram posts, and hiring flyers throughout the day.
2. **Narrow the list.** Search by keyword or company. Filter by source, city, time posted, role, skills, experience, and job category. Walk-ins can also be filtered by interview date.
3. **Open the original listing.** Review the full requirements and apply through the listing. For walk-ins, use the original flyer or contact details when available.

## <a href="#try-your-first-search"><img src="./docs/readme/section-accent.svg" width="33" height="19" alt="Link to this section" /></a>Try your first search

- **New to work?** Choose a city and select **0 years** to find listings that accept zero years of experience, including ranges such as **0–2 years**. Select **Exactly 0 years only** for the narrower search.
- **Looking for a walk-in?** Open **Walk-in Interview** and pick an interview date and a city. If few listings appear, clear the experience filter to see listings where the employer hasn’t specified years.
- **Checking when a job appeared?** Use **Posted Date** to narrow the results. Open the original listing to confirm the role is still accepting applications.

## <a href="#save-or-share-a-search"><img src="./docs/readme/section-accent.svg" width="33" height="19" alt="Link to this section" /></a>Save or share a search

All Jobs updates the URL as you change filters. Copy it to bookmark the search or send someone the same selection. Results reflect the current catalog when they open the link.

<a href="https://ragesh28.github.io/ALL_CAREER/#all_jobs?source=naukri&amp;city=Chennai&amp;experience=0&amp;category=software_technical">
  <img src="./docs/readme/shared-filters.svg" width="1040" alt="Try a shared search for Software Technical jobs on Naukri in Chennai that match zero years of experience." />
</a>

## <a href="#explore-all-career"><img src="./docs/readme/section-accent.svg" width="33" height="19" alt="Link to this section" /></a>Explore All Career

### [<img src="./docs/readme/nav-all-jobs.svg" width="328" height="58" alt="All Jobs" />](https://ragesh28.github.io/ALL_CAREER/#all_jobs)

Compare recent openings across sources. Browse software, nontechnical, and fresher roles.

### [<img src="./docs/readme/nav-walk-ins.svg" width="328" height="58" alt="Walk-in Interviews" />](https://ragesh28.github.io/ALL_CAREER/#all_jobs?walkin=1)

Find upcoming interviews by date and city. The interview date appears separately from the posting date.

### [<img src="./docs/readme/nav-big-company.svg" width="328" height="58" alt="Big Company Jobs" />](https://ragesh28.github.io/ALL_CAREER/#big_company_jobs)

Browse openings from major employers and follow links to their recruiting pages.

### [<img src="./docs/readme/nav-company-directory.svg" width="328" height="58" alt="Company Directory" />](https://ragesh28.github.io/ALL_CAREER/#career_explorer)

Find employers by name or location and open their official career sites.

### [<img src="./docs/readme/nav-learn-coding.svg" width="328" height="58" alt="Learn Coding" />](https://ragesh28.github.io/ALL_CAREER/#practice)

Practice company-specific questions, the Top 150, or the full catalog. Explore topics, difficulty levels, and supported languages.

On desktop, the optional Auto Apply extension can assist with supported applications after you review the selected jobs.

All Career is a personal and educational project. Confirm current dates and eligibility on the original listing. [MIT License](./LICENSE)


## Official company jobs: freshness and extraction

**Big Company Scraper 2** runs daily at **03:00 IST**, with 36 new boards and 19 recovered boards configured. Actual results and missing descriptions are reported per company.

- Native job IDs and canonical URLs prevent duplicates. Repeated scraping keeps the original discovery date.
- Jobs leave the visible catalog after 30 days. Their IDs remain while the original posting stays online, preventing an old listing from returning as new.
- Descriptions are read in memory to extract stated experience, salary, original posting date and walk-in details. Full descriptions are not saved; unknown facts stay blank.
- Big Company Jobs has an experience filter and conditional experience, salary and walk-in badges.
- String Theory reports new jobs by company/location and measured AI health. Checkpoints resume unfinished collection; provider quotas are respected.

[Workflow, secret setup, identity rules and recovery guide](docs/company-scraper-2.md)

### Walk-in dates and job filters

Walk-in listings require an explicit interview event. A phone number or a hiring flyer alone does not make a job a walk-in. Listings with a known interview end date leave active search after that day, using India time; archived identity receipts still prevent duplicates.

Big Company Jobs offers product/service company filters, city-only location labels, and an experience slider. Learn Coding’s Top Interview 150 follows the official LeetCode study plan, with topics and available acceptance/frequency data.

The admin dashboard has separate All Jobs and Big Company Jobs collection charts. New-job counts use recorded publication evidence; missing dates are shown as unrecorded, and repeat collection does not count an existing listing as new. Company website failures, alternate-route warnings, and proxy limits are reported separately.
