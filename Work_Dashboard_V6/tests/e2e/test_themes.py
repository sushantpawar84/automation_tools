"""Theme appearance, persistence, accessibility and preference failure handling."""
import pytest
from playwright.sync_api import expect

THEMES = ['classic', 'dark', 'retro', 'minecraft', 'beach', 'feel', 'gaming']


def appearance(page):
    return page.evaluate("""() => ['body','header','.side','#today .card'].map(selector => {
        const s=getComputedStyle(document.querySelector(selector));
        return [s.backgroundColor,s.backgroundImage,s.color,s.borderRadius,s.fontFamily,s.boxShadow];
    })""")


def assert_readable(page, selector, background=None):
    ratio = page.locator(selector).first.evaluate("""(el, background) => {
        const luminance=color=>{
            const rgb=color.match(/[\\d.]+/g).slice(0,3).map(Number).map(v=>{
                v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
            });
            return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
        };
        const fg=luminance(getComputedStyle(el).color);
        const bg=luminance(getComputedStyle(background?document.querySelector(background):el).backgroundColor);
        return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
    }""", background)
    assert ratio >= 4.5, f'{selector} contrast {ratio:.2f}:1 is below 4.5:1'


@pytest.mark.sanity
@pytest.mark.parametrize('theme', THEMES)
def test_theme_switch_persists_and_styles_dashboard_and_dialogs(app, theme):
    p = app.page
    select = p.get_by_label('Theme', exact=True)
    expect(select).to_have_value('classic')
    assert select.locator('option').evaluate_all('els=>els.map(el=>el.value)') == THEMES
    original = appearance(p)
    ids = app.today_ids()
    p.evaluate('window.themePageMarker=true')
    select.select_option(theme)
    expect(p.locator('html')).to_have_attribute('data-theme', theme)
    assert p.evaluate("localStorage.getItem('dashTheme')") == theme
    assert p.evaluate('window.themePageMarker') is True
    assert app.today_ids() == ids
    selected = appearance(p)
    assert (selected == original) == (theme == 'classic')
    if theme in ('dark', 'retro', 'gaming'):
        expect(p.locator('html')).to_have_css('color-scheme', 'dark')
        channels = p.locator('#today .card').first.evaluate(
            "el=>getComputedStyle(el).backgroundColor.match(/\\d+/g).slice(0,3).map(Number)")
        assert max(channels) < 65, 'Dark themes must actually have dark surfaces'
    if theme in ('retro', 'minecraft'):
        assert 'Courier New' in selected[3][4]
        assert selected[3][3] in ('1px', '2px')
    if theme != 'classic':
        for selector, bg in [('#today .card', None), ('.kv .k', '.side'),
                             ('#today .status', None), ('#btnCreateTask', None), ('#btnAddExisting', None)]:
            assert_readable(p, selector, bg)
    app.reload()
    expect(select).to_have_value(theme)
    assert appearance(p) == selected
    expect(p.locator('#themeNotice')).to_be_hidden()
    for opener, dialog in [('#btnCreateTask', '#newDlg'), ('#btnFindTasks', '#taskFinderDlg'),
                           ('#btnPlanWeek', '#planDlg'), ('#btnReports', '#reportsDlg')]:
        p.locator(opener).click()
        expect(p.locator(dialog)).to_be_visible()
        expect(p.locator(dialog)).to_have_css('background-color', selected[3][0])
        if theme != 'classic':
            assert_readable(p, dialog)
            if dialog == '#newDlg':
                assert_readable(p, '#newForm input[name=task]')
            if dialog == '#reportsDlg':
                expect(p.locator('.dueTile').first).to_be_visible()
                assert_readable(p, '.dueTile')
        p.locator(dialog).evaluate('el=>el.close()')
    select.select_option('classic')
    assert appearance(p) == original
    app.reload()
    expect(select).to_have_value('classic')
    assert appearance(p) == original


def test_switching_theme_keeps_an_unsaved_form_and_language(app):
    p = app.page
    p.locator('#btnCreateTask').click()
    task = p.locator('#newForm input[name=task]')
    task.fill('Unsaved theme test')
    p.evaluate("setTheme('dark')")
    expect(p.locator('#newDlg')).to_be_visible()
    expect(task).to_have_value('Unsaved theme test')
    p.locator('#newDlg').evaluate('el=>el.close()')
    p.locator('#langSelect').select_option('fr')
    expect(p.locator('#themeSelect option[value=dark]')).to_have_text('Thème sombre')
    expect(p.locator('#themeSelect')).to_have_value('dark')
    app.reload()
    expect(p.locator('#langSelect')).to_have_value('fr')
    expect(p.locator('#themeSelect')).to_have_value('dark')


@pytest.mark.parametrize('width', [320, 760])
@pytest.mark.parametrize('theme', ['dark', 'retro', 'minecraft', 'gaming'])
def test_theme_selector_is_keyboard_accessible_on_small_screens(app, width, theme):
    p = app.page
    p.set_viewport_size({'width': width, 'height': 900})
    select = p.get_by_label('Theme', exact=True)
    select.focus()
    select.press('ArrowDown')
    select.press('Enter')
    expect(select).to_be_focused()
    expect(select).to_have_value('dark')
    expect(p.locator('html')).to_have_attribute('data-theme', 'dark')
    select.select_option(theme)
    for selector in ['#themeSelect', '#langSelect']:
        box = p.locator(selector).bounding_box()
        assert 0 <= box['x'] and box['x'] + box['width'] <= width
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')


@pytest.mark.parametrize('saved', ['not-a-theme', 'focus'])
def test_unknown_saved_theme_reports_problem_and_recovers(app, saved):
    p = app.page
    p.evaluate("saved=>localStorage.setItem('dashTheme',saved)", saved)
    app.reload()
    expect(p.locator('#themeSelect')).to_have_value('classic')
    expect(p.locator('#themeNotice')).to_contain_text('Unrecognized theme')
    p.locator('#themeSelect').select_option('beach')
    expect(p.locator('#themeNotice')).to_be_hidden()
    app.reload()
    expect(p.locator('#themeSelect')).to_have_value('beach')


@pytest.mark.parametrize('theme', ['retro', 'minecraft', 'gaming'])
def test_gaming_materials_and_item_buttons_preserve_actions(app, theme):
    p = app.page
    p.locator('#themeSelect').select_option(theme)
    button = p.locator('#btnCreateTask')
    materials = button.evaluate("""el=>{
        const s=getComputedStyle(el),icon=getComputedStyle(el,'::before');
        return {shadow:s.boxShadow,border:s.borderTopWidth,image:s.backgroundImage,
                icon:icon.backgroundImage,iconWidth:icon.width};
    }""")
    assert 'inset' in materials['shadow']
    assert materials['border'] == '2px'
    if theme == 'minecraft':
        assert 'data:image/svg+xml' in materials['icon']
        assert materials['iconWidth'] == '20px'
        gem = p.locator('#btnAddExisting').evaluate("el=>getComputedStyle(el,'::before').backgroundImage")
        assert gem != materials['icon'], 'Action buttons should have distinct inventory items'
        assert_readable(p, '#btnColumnSettings')
    if theme == 'gaming':
        assert 'linear-gradient' in materials['image']
        button.hover()
        p.wait_for_function("getComputedStyle(document.getElementById('btnCreateTask')).transform!=='none'")
        p.emulate_media(reduced_motion='reduce')
        expect(button).to_have_css('transform', 'none')
        expect(button).to_have_css('transition-duration', '0s')
    button.click()
    expect(p.locator('#newDlg')).to_be_visible()
    task = p.locator('#newForm input[name=task]')
    task.fill('Game-styled controls still work')
    expect(task).to_have_value('Game-styled controls still work')


@pytest.mark.parametrize('method', ['getItem', 'setItem'])
def test_unavailable_theme_storage_does_not_prevent_switching(app, method):
    p = app.page
    p.add_init_script("""(() => {
        const method='%s',original=Storage.prototype[method];
        Storage.prototype[method]=function(key,...args){
            if(key==='dashTheme')throw new DOMException('Storage blocked','SecurityError');
            return original.call(this,key,...args);
        };
    })()""" % method)
    app.reload()
    if method == 'getItem':
        expect(p.locator('#themeNotice')).to_contain_text('Browser storage is unavailable')
    p.locator('#themeSelect').select_option('retro')
    expect(p.locator('html')).to_have_attribute('data-theme', 'retro')
    if method == 'setItem':
        expect(p.locator('#themeNotice')).to_contain_text('Browser storage is unavailable')
    p.locator('#btnCreateTask').click()
    expect(p.locator('#newDlg')).to_be_visible()
