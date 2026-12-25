cask "m3-code" do
  version "0.1.46"
  sha256 "c148faa1a3afd58506fb958e58f027f6e292e6ccc9feb31458a491ccc3cac66f"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
