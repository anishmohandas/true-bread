import { Component, OnInit, AfterViewInit, OnDestroy, Input, ElementRef, Renderer2, HostListener } from '@angular/core';
import { Router } from '@angular/router';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Article } from '../../shared/interfaces/article.interface';
import { ArticleService } from '../../services/article.service';

// Register ScrollTrigger plugin
if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

@Component({
  standalone: false,
  selector: 'app-featured-articles',
  templateUrl: './featured-articles.component.html',
  styleUrls: ['./featured-articles.component.scss']
})
export class FeaturedArticlesComponent implements OnInit, AfterViewInit, OnDestroy {
  @Input() articles: Article[] = [];
  loading = true;
  error = false;
  /** How many featured articles the strip shows; the rest are reached via "View all articles" */
  readonly maxFeatured = 8;
  private scrollTriggerInstance: ScrollTrigger | null = null;
  private isMobile = false;
  private isTablet = false;
  private horizontalSection: HTMLElement | null = null;
  private revealObserver: IntersectionObserver | null = null;
  private revealGate: IntersectionObserver | null = null;
  private imageDecodes = new WeakMap<HTMLImageElement, Promise<void>>();
  private layoutObserver: ResizeObserver | null = null;
  private settleTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private articleService: ArticleService,
    private router: Router,
    private elementRef: ElementRef,
    private renderer: Renderer2
  ) {
    this.isMobile = window.innerWidth <= 768;
    this.isTablet = window.innerWidth > 768 && window.innerWidth <= 1024;
  }
  
  @HostListener('window:resize', ['$event'])
  onResize(event: Event) {
    // Update device detection on resize
    const wasMobile = this.isMobile;
    const wasTablet = this.isTablet;
    
    this.isMobile = window.innerWidth <= 768;
    this.isTablet = window.innerWidth > 768 && window.innerWidth <= 1024;
    
    // Only reinitialize if device type changed
    if ((wasMobile !== this.isMobile) || (wasTablet !== this.isTablet)) {
      // Reinitialize horizontal scroll if needed
      if (this.horizontalSection) {
        // Clear existing scroll triggers
        if (this.scrollTriggerInstance) {
          this.scrollTriggerInstance.kill();
          this.scrollTriggerInstance = null;
        }
        
        // Reinitialize with new device settings
        setTimeout(() => {
          this.initializeHorizontalScroll();
        }, 100);
      }
    }
  }

  ngOnInit() {
    if (!this.articles?.length) {
      this.loadFeaturedArticles();
    } else {
      this.loading = false;
    }
  }

  ngAfterViewInit() {
    // Wait for DOM to be ready and ensure native scrolling is active
    setTimeout(() => {
      this.initializeHorizontalScroll();
    }, 1000); // Increased timeout to ensure app component has initialized native scrolling
  }

  ngOnDestroy() {
    this.revealObserver?.disconnect();
    this.revealGate?.disconnect();
    this.layoutObserver?.disconnect();
    clearInterval(this.settleTimer);

    // Clean up ScrollTrigger instances
    if (this.scrollTriggerInstance) {
      this.scrollTriggerInstance.kill();
    }
    ScrollTrigger.getAll().forEach(trigger => trigger.kill());
    
    // Remove test button if it exists
    const testButton = document.getElementById('horizontal-test-button');
    if (testButton) {
      testButton.remove();
    }
    
  }

  /** The newest featured articles (the API returns them newest first) */
  get visibleArticles(): Article[] {
    return (this.articles || []).slice(0, this.maxFeatured);
  }

  viewAllArticles() {
    this.router.navigate(['/articles']);
  }

  private loadFeaturedArticles() {
    this.loading = true;
    this.error = false;
    
    this.articleService.getFeaturedArticles().subscribe({
      next: (articles) => {
        if (!articles?.length) {
          this.error = true;
          this.loading = false;
          return;
        }
        
        this.articles = articles
          .filter((article): article is Article => 
            article !== null && 
            article !== undefined && 
            typeof article === 'object'
          )
          .map(article => this.transformArticle(article));
        
        this.loading = false;
        
        // Re-initialize horizontal scroll after articles are loaded
        setTimeout(() => {
          this.initializeHorizontalScroll();
        }, 100);
      },
      error: (error) => {
        console.error('Error fetching featured articles:', error);
        this.error = true;
        this.loading = false;
      }
    });
  }

  private transformArticle(article: Article): Article {
    const base = {
      id: article.id || '',
      title: 'Untitled Article',
      author: 'Unknown Author',
      category: 'Uncategorized',
      altText: 'Article image',
      imageUrl: '/assets/images/placeholder.jpg',
      content: article.content || '',
      excerpt: article.excerpt || '',
      publishDate: article.publishDate || new Date().toISOString(),
      readTime: article.readTime || 0,
      language: article.language || 'en' as const,
      tags: article.tags || []
    };

    if (article.language === 'ml') {
      return {
        ...base,
        ...article,
        title: article.titleMl || article.title || base.title,
        author: article.authorMl || article.author || base.author,
        category: article.categoryMl || article.category || base.category,
        altText: article.altTextMl || article.altText || base.altText,
        imageUrl: article.imageUrl || base.imageUrl
      };
    }

    return {
      ...base,
      ...article,
      title: article.title || base.title,
      author: article.author || base.author,
      category: article.category || base.category,
      altText: article.altText || base.altText,
      imageUrl: article.imageUrl || base.imageUrl
    };
  }

  navigateToArticle(articleId: string) {
    this.router.navigate(['/articles', articleId]);
  }

  handleImageError(event: Event) {
    if (event?.target) {
      const img = event.target as HTMLImageElement;
      img.src = '/assets/images/placeholder.jpg';
    }
  }

  private initializeHorizontalScroll() {
    console.log('🚀 Initializing horizontal scroll with mobile-first optimization');
    
    // Find the horizontal section
    this.horizontalSection = document.querySelector('.horizontal') as HTMLElement;
    const triggerElement = document.querySelector('#horizontal-scroll') as HTMLElement;
    
    if (!this.horizontalSection) {
      console.error('❌ Horizontal section (.horizontal) not found');
      return;
    }
    
    if (!triggerElement) {
      console.error('❌ Trigger element (#horizontal-scroll) not found');
      return;
    }

    console.log('✅ Elements found successfully');
    
    // Mobile-first approach: Use native scrolling for mobile devices
    if (this.isMobile) {
      console.log('📱 Mobile device detected - using native CSS scroll-snap');
      this.setupNativeScrolling();
      // The strip scrolls itself here, so it is the area cards fade in within
      this.setupCardReveal(this.horizontalSection);
      return;
    }

    // Tablet/desktop: cards move inside the section, which clips them
    this.setupCardReveal(triggerElement);

    // Only pin if the cards are wider than the section
    if (this.horizontalSection.scrollWidth <= triggerElement.clientWidth) {
      console.log('⚠️ No horizontal scrolling needed - content fits in viewport');
      return;
    }

    // Tablet and desktop: GSAP ScrollTrigger pinning the whole section.
    // (Tablets used to pin only the card track, which sits inside the section's
    // overflow:hidden box, so the pin's scroll length never reached the page and
    // only the first 3 cards could be reached.)
    console.log('🖥️ Tablet/desktop detected - using GSAP ScrollTrigger');
    this.setupDesktopScrolling(triggerElement);
  }
  
  private setupNativeScrolling() {
    if (!this.horizontalSection) return;
    
    // Add CSS classes for native scrolling
    this.renderer.addClass(this.horizontalSection, 'native-scroll');
    this.renderer.setStyle(this.horizontalSection, 'scroll-snap-type', 'x mandatory');
    this.renderer.setStyle(this.horizontalSection, 'overflow-x', 'scroll');
    // No scroll-behavior: smooth here: it animates every scroll position change,
    // which made the cards trail the finger.

    // Add scroll-snap-align to each slide
    const slides = this.horizontalSection.querySelectorAll('.slide');
    slides.forEach(slide => {
      this.renderer.setStyle(slide, 'scroll-snap-align', 'start');
    });
    
    // Add momentum scrolling for better feel
    this.renderer.setStyle(this.horizontalSection, '-webkit-overflow-scrolling', 'touch');
    
    // Add visual indicators for swipeable content
    this.addSwipeIndicators();

    // Swiping is left to the browser's native scrolling and scroll-snap: no
    // custom touch, drag or momentum handlers, so vertical page scrolling and
    // sideways swiping both work normally.
  }
  
  private setupDesktopScrolling(triggerElement: HTMLElement) {
    // Ensure ScrollTrigger is registered
    try {
      gsap.registerPlugin(ScrollTrigger);
      console.log('✅ ScrollTrigger registered successfully');
    } catch (error) {
      console.error('❌ Error registering ScrollTrigger:', error);
      return;
    }
    
    // Create the horizontal scroll animation with ScrollTrigger
    try {
      // Kill any existing ScrollTrigger instances for this element
      ScrollTrigger.getAll().forEach(trigger => {
        if (trigger.trigger === triggerElement) {
          trigger.kill();
        }
      });
      
      const track = this.horizontalSection!;

      // How far the track has to travel: its full width minus the visible width.
      // A function, not a number, so ScrollTrigger recalculates it on every
      // refresh (resize, fonts or images loading) via invalidateOnRefresh.
      const travel = () => Math.max(0, track.scrollWidth - triggerElement.clientWidth);

      // Create the animation timeline
      const tl = gsap.timeline();

      tl.to(track, {
        x: () => -travel(),
        ease: "none"
      });

      // Pin for exactly as long as the track travels (1:1): one pixel of
      // scrolling moves the cards one pixel sideways.
      this.scrollTriggerInstance = ScrollTrigger.create({
        trigger: triggerElement,
        start: "top top",
        end: () => `+=${travel()}`,
        pin: true,
        scrub: 0.3,
        animation: tl,
        invalidateOnRefresh: true,
        anticipatePin: 1,
        refreshPriority: -1,
        onEnter: () => { track.style.willChange = 'transform'; },
        onEnterBack: () => { track.style.willChange = 'transform'; },
        onLeave: () => { track.style.willChange = 'auto'; },
        onLeaveBack: () => { track.style.willChange = 'auto'; }
      });
      
      console.log('✅ Horizontal scroll ScrollTrigger created successfully');

      // Content above this section (images, other sections' data) can finish
      // loading after the pin is set up and push the section down, leaving the
      // pin's start stale (measured: 30 px, so the strip never reached its end).
      // Re-measure whenever the page height changes, debounced.
      this.layoutObserver?.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        let lastHeight = document.body.scrollHeight;
        let timer: ReturnType<typeof setTimeout> | undefined;
        this.layoutObserver = new ResizeObserver(() => {
          const height = document.body.scrollHeight;
          if (height === lastHeight) return;
          lastHeight = height;
          clearTimeout(timer);
          timer = setTimeout(() => ScrollTrigger.refresh(), 250);
        });
        this.layoutObserver.observe(document.body);
      }

      // Entrance animations in the sections above can still be moving this
      // section for a second or two after setup without changing the page
      // height (measured: 30 px over ~1.2 s). Watch its position for the first
      // 6 s and re-measure once it has moved and then stayed put.
      this.watchPinStart(triggerElement);
      
      // Refresh ScrollTrigger to ensure proper calculations
      ScrollTrigger.refresh();
      
    } catch (error) {
      console.error('❌ Error creating ScrollTrigger:', error);
    }
  }
  
  /** Refresh the pin once this section's position on the page settles after moving */
  private watchPinStart(section: HTMLElement) {
    clearInterval(this.settleTimer);
    const pageTop = () => Math.round((section.parentElement ?? section).getBoundingClientRect().top + window.scrollY);
    let last = pageTop();
    let moved = false;
    let steady = 0;
    let checks = 0;

    this.settleTimer = setInterval(() => {
      const top = pageTop();
      if (top !== last) {
        last = top;
        moved = true;
        steady = 0;
      } else if (moved && ++steady === 2) {
        moved = false;
        ScrollTrigger.refresh();
      }
      if (++checks >= 24) clearInterval(this.settleTimer); // 24 × 250 ms = 6 s
    }, 250);
  }

  /**
   * Per-card fade-in. Each card fades in as it reaches the visible area of
   * `root` (the section on tablet/desktop, the scrolling strip on phones):
   *  - it starts as soon as the card's edge enters, so the fade happens on
   *    screen (the original waited until 10% of the card was in view);
   *  - cards revealed together (the first screenful) are staggered by 120 ms;
   *    a card scrolled in later fades in on its own, with no delay;
   *  - cards are only hidden once this runs (`reveal-ready`), so if it never
   *    runs they are simply visible.
   */
  private setupCardReveal(root: HTMLElement) {
    if (!this.horizontalSection || typeof IntersectionObserver === 'undefined') return;
    const track = this.horizontalSection;

    // Setup can run more than once: replace any earlier observers
    this.revealObserver?.disconnect();
    this.revealGate?.disconnect();

    track.classList.add('reveal-ready');
    this.prepareCardImages(track);

    // The card observer measures against `root`, not the screen, so it would
    // reveal the first cards while the section is still further down the page.
    // Start it only once the first card is three-quarters on screen, so the
    // first cards fade in while the visitor is looking at them. (Gating on a
    // quarter of the full-screen section let the fade finish before the cards,
    // which sit mid-section, came into view.) Uses the visible fraction, not
    // isIntersecting, which is already true when a sliver is visible.
    const firstCard = track.querySelector('.slide') as HTMLElement | null;
    const gateTarget = firstCard ?? root;
    const gateRatio = 0.75;
    this.revealGate = new IntersectionObserver((entries) => {
      if (entries.some(e => e.intersectionRatio >= gateRatio)) {
        this.revealGate?.disconnect();
        this.revealGate = null;
        this.observeCards(root);
      }
    }, { threshold: gateRatio });
    this.revealGate.observe(gateTarget);
  }

  /**
   * Start loading every card image now (they are lazy by default, so cards
   * further along were still empty when they slid in) and decode them off the
   * main thread with img.decode(), so revealing a card never blocks a frame.
   */
  private prepareCardImages(track: HTMLElement) {
    track.querySelectorAll<HTMLImageElement>('.slide img').forEach(img => {
      img.loading = 'eager';
      if (!this.imageDecodes.has(img)) {
        this.imageDecodes.set(img, img.decode().catch(() => undefined));
      }
    });
  }

  /** Resolves when the cards' images are decoded, or after `maxWaitMs` */
  private imagesReady(cards: HTMLElement[], maxWaitMs: number): Promise<void> {
    const decodes = cards
      .map(card => card.querySelector('img'))
      .filter((img): img is HTMLImageElement => !!img)
      .map(img => this.imageDecodes.get(img) ?? img.decode().catch(() => undefined));
    const timeout = new Promise<void>(resolve => setTimeout(resolve, maxWaitMs));
    return Promise.race([Promise.all(decodes).then(() => undefined), timeout]);
  }

  private observeCards(root: HTMLElement) {
    if (!this.horizontalSection) return;
    const track = this.horizontalSection;

    this.revealObserver = new IntersectionObserver((entries) => {
      const entering = entries
        .filter(e => e.isIntersecting && !e.target.classList.contains('in-view'))
        .map(e => e.target as HTMLElement)
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

      if (!entering.length) return;
      entering.forEach(card => this.revealObserver?.unobserve(card)); // reveal once

      // Fade in only once the images are decoded: decoding a large photo at the
      // moment it first becomes visible froze the page for ~0.5 s mid-fade, so
      // the cards appeared to pop in. Capped so a slow image can't hold it back.
      this.imagesReady(entering, 700).then(() => {
        entering.forEach((card, i) => {
          card.style.transitionDelay = `${Math.min(i, 5) * 120}ms`;
          card.classList.add('in-view');
        });
      });
    }, {
      root,
      // Start the fade as the card's edge crosses into view, so the fade itself
      // is seen. (Starting earlier made cards finish fading off-screen.)
      rootMargin: '0px',
      threshold: 0
    });

    track.querySelectorAll('.slide').forEach(card => {
      if (!card.classList.contains('in-view')) {
        this.revealObserver!.observe(card);
      }
    });
  }

  private addSwipeIndicators() {
    if (!this.horizontalSection) return;
    // Setup can run more than once; add the hint only once
    if (this.horizontalSection.parentElement?.querySelector('.swipe-indicator')) return;

    // Add visual indicator for swipeable content
    const indicator = document.createElement('div');
    indicator.className = 'swipe-indicator';
    indicator.innerHTML = `
      <div class="swipe-hint">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <path d="M9 18l6-6-6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
    `;
    
    this.horizontalSection.parentElement?.appendChild(indicator);
  }
  
  
}
